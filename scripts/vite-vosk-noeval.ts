// Plugin de Vite: quita `new Function` del worker de vosk-browser (detector de la palabra «Atlas»).
// Emscripten (embind) genera dos funciones con codigo dinamico; aqui se cambian por sus versiones
// sin eval (las de DYNAMIC_EXECUTION=0). Asi la pagina no necesita 'unsafe-eval' en su CSP.
// Si una actualizacion de vosk-browser cambia ese codigo, la compilacion falla con un aviso claro.

import type { Plugin } from 'vite';

const NAMED_START = 'function createNamedFunction(name,body){';
const NAMED_FIX =
  'function createNamedFunction(name,body){name=makeLegalFunctionName(name);' +
  'var f=function(){"use strict";return body.apply(this,arguments)};' +
  'try{Object.defineProperty(f,"name",{value:name})}catch(e){}return f}';

const INVOKER_START = 'function craftInvokerFunction(';
const INVOKER_END = 'new_(Function,args1).apply(null,args2);return invokerFunction}';
export const INVOKER_FIX = `function craftInvokerFunction(humanName,argTypes,classType,cppInvokerFunc,cppTargetFunc){
var argCount=argTypes.length;
if(argCount<2){throwBindingError("argTypes array size mismatch! Must at least get return value and 'this' types!")}
var isClassMethodFunc=argTypes[1]!==null&&classType!==null;
var needsDestructorStack=false;
for(var i=1;i<argTypes.length;++i){if(argTypes[i]!==null&&argTypes[i].destructorFunction===undefined){needsDestructorStack=true;break}}
var returns=argTypes[0].name!=="void";
var expected=argCount-2;
return function(){
if(arguments.length!==expected){throwBindingError("function "+humanName+" called with "+arguments.length+" arguments, expected "+expected+" args!")}
var destructors=needsDestructorStack?[]:null;
var wired=new Array(expected);
var callArgs=[cppTargetFunc];
var thisWired;
if(isClassMethodFunc){thisWired=argTypes[1].toWireType(destructors,this);callArgs.push(thisWired)}
for(var j=0;j<expected;++j){wired[j]=argTypes[j+2].toWireType(destructors,arguments[j]);callArgs.push(wired[j])}
var rv=cppInvokerFunc.apply(null,callArgs);
if(needsDestructorStack){runDestructors(destructors)}else{
for(var k=isClassMethodFunc?1:2;k<argTypes.length;++k){var param=k===1?thisWired:wired[k-2];if(argTypes[k].destructorFunction!==null){argTypes[k].destructorFunction(param)}}}
if(returns){return argTypes[0].fromWireType(rv)}
}}`;

const CALLER_START = 'function __emval_get_method_caller(';
export const CALLER_FIX = `function __emval_get_method_caller(argCount,argTypes){
var types=__emval_lookupTypes(argCount,argTypes);
var retType=types[0];
var caller=function(handle,name,destructors,args){
var offset=0;var a=new Array(argCount-1);
for(var i=0;i<argCount-1;++i){a[i]=types[1+i].readValueFromPointer(args+offset);offset+=types[i+1]["argPackAdvance"]}
var rv=handle[name].apply(handle,a);
for(var j=0;j<argCount-1;++j){if(types[j+1]["deleteObject"]){types[j+1].deleteObject(a[j])}}
if(!retType.isVoid){return retType.toWireType(destructors,rv)}
};
return __emval_addMethodCaller(caller)}`;

/** Cambia una funcion completa (desde `start` hasta el `}` que cierra sus llaves). */
function replaceFunction(src: string, start: string, fix: string): string {
  const i = src.indexOf(start);
  if (i < 0) throw new Error(`vosk-noeval: no encuentro ${start}`);
  let depth = 0;
  for (let j = src.indexOf('{', i); j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}' && --depth === 0) return src.slice(0, i) + fix + src.slice(j + 1);
  }
  throw new Error(`vosk-noeval: ${start} sin cerrar`);
}

/** Parchea el codigo del worker (texto ya decodificado). */
export function patchVoskWorker(worker: string): string {
  let w = replaceFunction(worker, NAMED_START, NAMED_FIX);
  const a = w.indexOf(INVOKER_START);
  const b = w.indexOf(INVOKER_END, a);
  if (a < 0 || b < 0) throw new Error('vosk-noeval: craftInvokerFunction ha cambiado');
  w = w.slice(0, a) + INVOKER_FIX + w.slice(b + INVOKER_END.length);
  w = replaceFunction(w, CALLER_START, CALLER_FIX);
  if (/new Function|new_\(Function/.test(w)) throw new Error('vosk-noeval: quedan usos de new Function');
  return w;
}

const WORKER_RE = /createBase64WorkerFactory\('([A-Za-z0-9+/=]+)'/;

/** Parchea vosk.js entero (el worker va dentro en base64). */
export function patchVoskBundle(code: string): string {
  const m = WORKER_RE.exec(code);
  if (!m) throw new Error('vosk-noeval: no encuentro el worker de vosk-browser');
  const worker = Buffer.from(m[1]!, 'base64').toString('utf8');
  const fixed = Buffer.from(patchVoskWorker(worker), 'utf8').toString('base64');
  return code.slice(0, m.index) + `createBase64WorkerFactory('${fixed}'` + code.slice(m.index + m[0].length);
}

export function voskNoEval(): Plugin {
  return {
    name: 'vosk-noeval',
    enforce: 'pre',
    transform(code, id) {
      if (!/vosk-browser[\\/]dist[\\/]vosk\.js$/.test(id.split('?')[0]!)) return null;
      return { code: patchVoskBundle(code), map: null };
    },
  };
}
