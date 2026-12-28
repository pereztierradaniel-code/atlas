// Asistente de nutricion local, sin IA: entiende ordenes sencillas para
// registrar comidas y consultar lo que queda del dia. Siempre propone; nunca guarda.

import type { Food, Macros, MealSlot, MealUnit, NutritionGoal } from '@shared/types';

export interface AssistantReply {
  reply: string;
  proposal: { foodId: string; quantity: number; unit: MealUnit; slot: MealSlot } | null;
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .trim();

function slotFromText(t: string): MealSlot {
  if (/desayun/.test(t)) return 'desayuno';
  if (/cena|cene/.test(t)) return 'cena';
  if (/snack|merienda|picoteo/.test(t)) return 'snack';
  if (/comida|almuerz|comi\b/.test(t)) return 'comida';
  const h = new Date().getHours();
  return h < 11 ? 'desayuno' : h < 17 ? 'comida' : 'cena';
}

export function findFood(foods: Food[], text: string): Food | null {
  const t = norm(text);
  let best: { food: Food; score: number } | null = null;
  for (const f of foods) {
    const words = norm(f.name).split(/\s+/).filter((w) => w.length > 2);
    const score = words.filter((w) => t.includes(w)).length / Math.max(1, words.length);
    if (score > 0 && (!best || score > best.score)) best = { food: f, score };
  }
  return best && best.score >= 0.5 ? best.food : null;
}

export function localAssistant(message: string, foods: Food[], totals: Macros, goal: NutritionGoal | null): AssistantReply {
  const t = norm(message);
  const r = (n: number) => Math.round(n);

  if (/(queda|restante|cuanto llevo|resumen|total)/.test(t)) {
    if (!goal?.kcal) {
      return { reply: `Hoy llevas ${r(totals.kcal)} kcal (${r(totals.protein)} g P, ${r(totals.carbs)} g C, ${r(totals.fat)} g G). No tienes objetivos configurados.`, proposal: null };
    }
    const rest = (g: number | null, v: number) => (g ? `${r(g - v)}` : '-');
    return {
      reply: `Llevas ${r(totals.kcal)} de ${goal.kcal} kcal. Te quedan ${rest(goal.kcal, totals.kcal)} kcal, ${rest(goal.protein, totals.protein)} g de proteína, ${rest(goal.carbs, totals.carbs)} g de carbohidratos y ${rest(goal.fat, totals.fat)} g de grasa (valores estimados).`,
      proposal: null,
    };
  }

  if (/(anade|añade|apunta|registra|he comido|comi|tome|he tomado)/.test(t) || /\d/.test(t)) {
    const food = findFood(foods, t);
    if (!food) return { reply: 'No encuentro ese alimento en tu catálogo. Puedes crearlo en "Registro de alimentos" con sus valores por 100 g.', proposal: null };
    const m = /(\d+(?:[.,]\d+)?)\s*(g|gr|gramos|ml|mililitros|unidad(?:es)?|ud|uds|x)?/.exec(t);
    let quantity = m ? Number(m[1]!.replace(',', '.')) : food.unitSize ? 1 : 100;
    let unit: MealUnit = food.basis;
    const u = m?.[2];
    if (u && /^(unidad|ud|uds|x)/.test(u)) unit = 'unidad';
    else if (u && /^ml|mililitros/.test(u)) unit = 'ml';
    else if (u) unit = 'g';
    else if (food.unitSize && quantity < 20) unit = 'unidad';
    if (unit === 'unidad' && !food.unitSize) unit = food.basis;
    if (unit !== 'unidad' && unit !== food.basis) unit = food.basis;
    if (!(quantity > 0)) quantity = 1;
    const slot = slotFromText(t);
    const label = unit === 'unidad' ? `${quantity} ${food.unitName ?? 'unidad'}` : `${quantity} ${unit}`;
    return { reply: `Propuesta: ${label} de ${food.name} en ${slot}. Revisa la cantidad y confirma para guardarla.`, proposal: { foodId: food.id, quantity, unit, slot } };
  }

  return {
    reply: 'Soy el asistente local (sin IA). Puedo registrar comidas, por ejemplo "añade 150 g de pechuga de pollo en la comida", o decirte lo que te queda del día ("¿cuánto me queda?"). Para respuestas abiertas configura un proveedor de IA.',
    proposal: null,
  };
}
