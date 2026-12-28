// Datos de demostracion. TODO lo que se crea aqui lleva isDemo = true y se
// muestra con la etiqueta "Demo". Las noticias, publicaciones, videos y
// correos son ficticios y estan redactados para que no puedan confundirse con
// actualidad real (fuentes y remitentes "Ejemplo").

import { addDays, isoWeekday, todayIn, zonedToUtc, type DateStr } from '@shared/time';
import type { Routine } from '@shared/types';
import type { AppContext } from '../context';
import { transaction } from '../db/db';

export function seedDemo(ctx: AppContext): void {
  const tz = ctx.timeZone();
  const today = todayIn(tz, ctx.now());
  const at = (date: DateStr, time: string) => zonedToUtc(date, time, tz).toISOString();
  const r = ctx.repos;
  const demo = { isDemo: true };

  transaction(ctx.db, () => {
    // ---------- Nutricion ----------
    // Valores aproximados de referencia por 100 g/ml, solo para la demostracion.
    const foodDefs = [
      ['Pechuga de pollo', 'g', 165, 31, 0, 3.6, null, null, true],
      ['Arroz blanco cocido', 'g', 130, 2.7, 28, 0.3, null, null, true],
      ['Huevo', 'g', 143, 12.6, 0.7, 9.5, 60, 'huevo', true],
      ['Avena', 'g', 379, 13, 67, 6.5, null, null, false],
      ['Plátano', 'g', 89, 1.1, 23, 0.3, 120, 'plátano', true],
      ['Yogur natural', 'g', 61, 3.5, 4.7, 3.3, 125, 'envase', false],
      ['Leche semidesnatada', 'ml', 46, 3.2, 4.8, 1.6, 250, 'vaso', false],
      ['Aceite de oliva', 'ml', 884, 0, 0, 100, 10, 'cucharada', false],
      ['Pan integral', 'g', 247, 13, 41, 3.4, 30, 'rebanada', false],
      ['Salmón', 'g', 208, 20, 0, 13, null, null, false],
      ['Brócoli', 'g', 34, 2.8, 7, 0.4, null, null, false],
      ['Almendras', 'g', 579, 21, 22, 50, null, null, false],
    ] as const;
    const foods = foodDefs.map(([name, basis, kcal, p, c, f, unitSize, unitName, favorite]) =>
      r.foods.insert({
        ...demo, name, basis, kcalPer100: kcal, proteinPer100: p, carbsPer100: c, fatPer100: f,
        unitSize, unitName, favorite, source: 'manual',
      }),
    );
    const food = (name: string) => foods.find((f) => f.name === name)!.id;

    r.nutritionGoals.insert({ ...demo, validFrom: addDays(today, -60), kcal: 2400, protein: 150, carbs: 270, fat: 75 });

    const dayMeals: [string, 'desayuno' | 'comida' | 'cena' | 'snack', number, 'g' | 'ml' | 'unidad'][] = [
      ['Avena', 'desayuno', 60, 'g'],
      ['Leche semidesnatada', 'desayuno', 1, 'unidad'],
      ['Plátano', 'desayuno', 1, 'unidad'],
      ['Pechuga de pollo', 'comida', 180, 'g'],
      ['Arroz blanco cocido', 'comida', 200, 'g'],
      ['Aceite de oliva', 'comida', 1, 'unidad'],
      ['Yogur natural', 'snack', 1, 'unidad'],
      ['Almendras', 'snack', 25, 'g'],
      ['Salmón', 'cena', 150, 'g'],
      ['Brócoli', 'cena', 200, 'g'],
      ['Pan integral', 'cena', 2, 'unidad'],
    ];
    for (let d = -13; d <= 0; d++) {
      const date = addDays(today, d);
      // Hoy solo se registran desayuno y comida; dias pasados con ligeras variaciones.
      const entries = d === 0 ? dayMeals.slice(0, 6) : dayMeals;
      entries.forEach(([name, slot, qty, unit], i) => {
        const factor = unit === 'unidad' ? 1 : 1 + (((d * 7 + i * 3) % 5) - 2) * 0.08;
        r.meals.insert({ ...demo, date, slot, foodId: food(name), quantity: Math.round(qty * factor), unit, origin: 'manual', note: null });
      });
    }

    // ---------- Gimnasio ----------
    const exDefs = [
      ['Press banca', 'Pecho'], ['Press inclinado mancuernas', 'Pecho'], ['Fondos', 'Tríceps'],
      ['Sentadilla', 'Pierna'], ['Peso muerto rumano', 'Pierna'], ['Prensa', 'Pierna'],
      ['Dominadas', 'Espalda'], ['Remo con barra', 'Espalda'], ['Curl bíceps', 'Bíceps'],
    ] as const;
    const ex = exDefs.map(([name, muscleGroup]) => r.exercises.insert({ ...demo, name, muscleGroup }));
    const exId = (n: string) => ex.find((e) => e.name === n)!.id;

    const routines: { name: string; weekdays: number[]; exercises: Routine['exercises'] }[] = [
      { name: 'Empuje: pecho y tríceps', weekdays: [1, 4], exercises: [
        { exerciseId: exId('Press banca'), sets: 4, reps: 8, weight: 70 },
        { exerciseId: exId('Press inclinado mancuernas'), sets: 3, reps: 10, weight: 24 },
        { exerciseId: exId('Fondos'), sets: 3, reps: 12, weight: 0 },
      ] },
      { name: 'Pierna', weekdays: [2, 5], exercises: [
        { exerciseId: exId('Sentadilla'), sets: 4, reps: 6, weight: 90 },
        { exerciseId: exId('Peso muerto rumano'), sets: 3, reps: 8, weight: 80 },
        { exerciseId: exId('Prensa'), sets: 3, reps: 12, weight: 160 },
      ] },
      { name: 'Tirón: espalda y bíceps', weekdays: [3, 6], exercises: [
        { exerciseId: exId('Dominadas'), sets: 4, reps: 8, weight: 0 },
        { exerciseId: exId('Remo con barra'), sets: 4, reps: 8, weight: 60 },
        { exerciseId: exId('Curl bíceps'), sets: 3, reps: 12, weight: 14 },
      ] },
    ];
    const routineRows = routines.map((rt) => r.routines.insert({ ...demo, ...rt }));

    // Historial: 6 semanas de sesiones completadas con progresion moderada.
    for (let w = 6; w >= 1; w--) {
      routineRows.forEach((rt, idx) => {
        const date = addDays(today, -w * 7 + idx);
        const session = r.sessions.insert({ ...demo, routineId: rt.id, title: rt.name, date, status: 'completada', notes: null });
        rt.exercises.forEach((re) => {
          const progress = (6 - w) * (re.weight && re.weight >= 50 ? 2.5 : re.weight ? 1 : 0);
          for (let s = 1; s <= re.sets; s++) {
            r.sets.insert({
              ...demo, sessionId: session.id, exerciseId: re.exerciseId, setNumber: s,
              reps: re.reps + (re.weight ? 0 : Math.max(0, 3 - w)) - (s === re.sets && w % 2 === 0 ? 1 : 0),
              weight: (re.weight ?? 0) + progress, completed: true,
            });
          }
        });
      });
    }

    // ---------- Sueno ----------
    for (let d = -20; d <= 0; d++) {
      const date = addDays(today, d);
      const bedMin = 23 * 60 + ((d * 17) % 60 + 60) % 60 - 20;
      const wakeMin = 7 * 60 + ((d * 11) % 45 + 45) % 45;
      const bed = new Date(Date.parse(at(addDays(date, -1), '00:00')) + bedMin * 60_000).toISOString();
      const wake = new Date(Date.parse(at(date, '00:00')) + wakeMin * 60_000).toISOString();
      r.sleep.insert({ ...demo, date, bedTime: bed, wakeTime: wake, quality: 62 + ((d * 13) % 25 + 25) % 25, origin: 'manual', note: null });
    }

    // ---------- Proyectos y tareas ----------
    const p1 = r.projects.insertAt({ ...demo, name: 'Personal OS', description: 'Construir el dashboard personal (proyecto de ejemplo).', color: '#A18BFF', archived: false }, at(addDays(today, -40), '09:00'));
    const p2 = r.projects.insertAt({ ...demo, name: 'Oposición / formación', description: 'Plan de estudio de ejemplo.', color: '#54D9F5', archived: false }, at(addDays(today, -35), '09:00'));
    const taskDefs: [string, typeof p1 | null, number, 'alta' | 'media' | 'baja', number | null, string | null, number | null][] = [
      // titulo, proyecto, peso, prioridad, dias hasta vencimiento, hora, dias desde que se completo (null = pendiente)
      ['Definir requisitos', p1, 2, 'alta', -30, null, 30],
      ['Diseño del sistema visual', p1, 3, 'alta', -20, null, 21],
      ['Modelo de datos', p1, 3, 'alta', -14, null, 13],
      ['Página de inicio', p1, 2, 'media', -7, null, 6],
      ['Integración bancaria', p1, 4, 'media', 10, null, null],
      ['Pruebas en móvil', p1, 2, 'media', 3, null, null],
      ['Tema 1: repaso', p2, 1, 'media', -25, null, 24],
      ['Tema 2: esquemas', p2, 1, 'media', -12, null, 10],
      ['Tema 3: test', p2, 1, 'alta', 0, '18:00', null],
      ['Tema 4: lectura', p2, 1, 'baja', 5, null, null],
      ['Revisar presupuesto mensual', null, 1, 'alta', 0, '10:00', null],
      ['Llamar al taller', null, 1, 'media', 0, '13:30', null],
      ['Comprar proteína', null, 1, 'baja', 0, null, null],
    ];
    const tasks = taskDefs.map(([title, project, weight, priority, due, time, doneAgo]) =>
      r.tasks.insertAt(
        {
          ...demo, title, notes: null, projectId: project?.id ?? null, weight, priority,
          dueDate: due === null ? null : addDays(today, due), dueTime: time,
          status: doneAgo === null ? 'pendiente' : 'completada',
          completedAt: doneAgo === null ? null : at(addDays(today, -doneAgo), '19:00'),
        },
        at(addDays(today, project === p1 ? -38 : project === p2 ? -33 : -1), '09:00'),
      ),
    );
    ctx.kv.set('settings', { ...ctx.settings(), activeProjectId: p1.id });

    // ---------- Calendario ----------
    const evDefs: [number, string, string, string, string | null][] = [
      [0, '09:30', '10:00', 'Reunión de seguimiento (ejemplo)', 'Videollamada'],
      [0, '19:00', '20:15', 'Gimnasio', null],
      [1, '12:00', '13:00', 'Comida con Ana (ejemplo)', null],
      [3, '17:00', '18:00', 'Dentista (ejemplo)', null],
      [6, '10:00', '11:30', 'Revisión del proyecto', null],
    ];
    for (const [d, s, e, title, location] of evDefs) {
      r.events.insert({ ...demo, title, description: null, location, start: at(addDays(today, d), s), end: at(addDays(today, d), e), allDay: false, source: 'internal', externalId: null });
    }

    // ---------- Tiempo (trabajo, ocio y uso de dispositivos) ----------
    for (let d = -13; d <= 0; d++) {
      const date = addDays(today, d);
      const weekend = isoWeekday(date) >= 6;
      const blocks: [string, string, 'trabajo' | 'ocio', 'ordenador' | 'movil' | null, string | null, string | null][] = weekend
        ? [
            ['11:00', '12:30', 'ocio', 'movil', 'YouTube', null],
            ['17:00', '19:00', 'ocio', 'ordenador', 'Steam', null],
            ['22:00', '23:00', 'ocio', 'movil', 'Instagram', null],
          ]
        : [
            ['09:00', '11:30', 'trabajo', 'ordenador', 'VS Code', p1.id],
            ['12:00', '13:30', 'trabajo', 'ordenador', 'Navegador', p2.id],
            ['14:30', '15:00', 'ocio', 'movil', 'Instagram', null],
            ['16:00', '17:30', 'trabajo', 'ordenador', 'VS Code', p1.id],
            ['21:00', '22:30', 'ocio', 'ordenador', 'Netflix', null],
            ['22:45', '23:15', 'ocio', 'movil', 'YouTube', null],
          ];
      // Hoy solo hasta media manana.
      for (const [s, e, category, device, app, projectId] of d === 0 ? blocks.slice(0, 1) : blocks) {
        r.timeEntries.insert({
          ...demo, start: at(date, s), end: at(date, e), category, device, app, projectId,
          taskId: projectId === p1.id ? tasks[5]!.id : null, origin: 'manual', note: null,
        });
      }
    }

    // ---------- Finanzas ----------
    const acc1 = r.accounts.insert({ ...demo, name: 'Cuenta corriente (ejemplo)', institution: 'Banco Ejemplo', type: 'corriente', currency: 'EUR', balance: 2450.32, balanceDate: at(today, '08:00'), balanceOrigin: 'demo', includeInTotal: true, mirrorOfAccountId: null });
    const acc2 = r.accounts.insert({ ...demo, name: 'Ahorro (ejemplo)', institution: 'Banco Ejemplo', type: 'ahorro', currency: 'EUR', balance: 8200, balanceDate: at(today, '08:00'), balanceOrigin: 'demo', includeInTotal: true, mirrorOfAccountId: null });
    r.accounts.insert({ ...demo, name: 'Tarjeta débito (ejemplo)', institution: 'Banco Ejemplo', type: 'tarjeta', currency: 'EUR', balance: 2450.32, balanceDate: at(today, '08:00'), balanceOrigin: 'demo', includeInTotal: true, mirrorOfAccountId: acc1.id });

    const tx = (accountId: string, date: DateStr, amount: number, description: string, category: string, type: 'ingreso' | 'gasto' | 'transferencia', extra: { status?: 'confirmada' | 'pendiente'; transferGroupId?: string } = {}) =>
      r.transactions.insert({ ...demo, accountId, date, amount, description, category, type, status: extra.status ?? 'confirmada', transferGroupId: extra.transferGroupId ?? null, origin: 'manual', externalId: null });

    const spend: [string, string, number][] = [
      ['Supermercado', 'Alimentación', 54.3], ['Cafetería', 'Ocio', 4.2], ['Gasolina', 'Transporte', 45],
      ['Restaurante', 'Ocio', 32.5], ['Farmacia', 'Salud', 12.8], ['Supermercado', 'Alimentación', 38.9],
      ['Suscripción streaming', 'Suscripciones', 12.99], ['Ropa', 'Compras', 59.95],
    ];
    for (let m = 5; m >= 0; m--) {
      const monthStart = addDays(today, -m * 30);
      tx(acc1.id, `${monthStart.slice(0, 7)}-01`, 2100, 'Nómina (ejemplo)', 'Salario', 'ingreso');
      tx(acc1.id, `${monthStart.slice(0, 7)}-02`, -750, 'Alquiler (ejemplo)', 'Vivienda', 'gasto');
      const g = `demo-tr-${m}`;
      tx(acc1.id, `${monthStart.slice(0, 7)}-03`, -300, 'Traspaso a ahorro', 'Transferencia', 'transferencia', { transferGroupId: g });
      tx(acc2.id, `${monthStart.slice(0, 7)}-03`, 300, 'Traspaso desde corriente', 'Transferencia', 'transferencia', { transferGroupId: g });
      tx(acc1.id, `${monthStart.slice(0, 7)}-05`, -45, 'Gimnasio (ejemplo)', 'Salud', 'gasto');
    }
    for (let d = -40; d <= 0; d++) {
      const date = addDays(today, d);
      if (((d % 3) + 3) % 3 !== 0) continue;
      const [description, category, amount] = spend[((d % spend.length) + spend.length) % spend.length]!;
      tx(acc1.id, date, -amount, `${description} (ejemplo)`, category, 'gasto');
    }
    tx(acc1.id, today, -23.4, 'Compra online (ejemplo)', 'Compras', 'gasto', { status: 'pendiente' });

    r.scheduled.insert({ ...demo, accountId: acc1.id, date: addDays(today, 4), amount: -65, description: 'Factura luz (prevision de ejemplo)', category: 'Suministros', source: 'forecast' });
    r.scheduled.insert({ ...demo, accountId: acc1.id, date: addDays(today, 9), amount: -12.99, description: 'Suscripción streaming (prevision de ejemplo)', category: 'Suscripciones', source: 'forecast' });

    // ---------- Actualidad (ficticia y etiquetada) ----------
    const newsDefs: [string, string, string[], number][] = [
      ['[EJEMPLO] Un banco central ficticio mantiene los tipos de interés', 'Texto de demostración: muestra cómo se vería una noticia sobre política monetaria con su fuente, fecha y motivo de relevancia.', ['Tipos de interés', 'Bancos centrales'], 80],
      ['[EJEMPLO] Dato ficticio de inflación por debajo de lo esperado', 'Texto de demostración para el módulo de noticias. No corresponde a ningún dato real publicado.', ['Inflación'], 60],
      ['[EJEMPLO] Empresa ficticia presenta resultados trimestrales', 'Texto de demostración sobre resultados empresariales.', ['Resultados empresariales'], 40],
      ['[EJEMPLO] El precio ficticio del crudo sube por tensiones', 'Texto de demostración sobre energía y geopolítica.', ['Energía y materias primas', 'Geopolítica'], 35],
    ];
    newsDefs.forEach(([title, summary, reasons, relevance], i) =>
      r.news.insert({ ...demo, sourceName: 'Fuente de ejemplo', title, url: null, publishedAt: at(today, `0${7 + i}:00`), summary, relevance, relevanceReasons: reasons, feed: 'demo' }),
    );
    r.briefings.insert({
      ...demo, date: today, generatedBy: 'demo',
      facts: ['[Ejemplo] Un banco central ficticio mantuvo los tipos sin cambios.', '[Ejemplo] Un dato ficticio de inflación quedó por debajo de la previsión.'],
      interpretations: ['[Ejemplo] Algunos analistas ficticios lo interpretan como una pausa prolongada.'],
      consequences: ['[Ejemplo] Posible efecto en hipotecas variables si se confirmara la tendencia (no es una predicción).'],
    });
    r.posts.insert({ ...demo, platform: 'x', author: 'Cuenta de ejemplo', handle: '@ejemplo_economia', text: '[EJEMPLO] Así se mostraría una publicación de X cuando se conecte una cuenta autorizada.', url: null, publishedAt: at(today, '08:15') });
    r.posts.insert({ ...demo, platform: 'x', author: 'Analista de ejemplo', handle: '@analista_demo', text: '[EJEMPLO] Hilo ficticio sobre los mercados de deuda. Sin valor informativo.', url: null, publishedAt: at(addDays(today, -1), '18:40') });
    r.videos.insert({ ...demo, title: '[EJEMPLO] Vídeo de resumen de actualidad', channel: 'Canal de ejemplo', url: 'https://www.youtube.com/', thumbnailUrl: null, publishedAt: at(today, '07:00'), verifiedSummary: false });

    // ---------- Correo (sintetico) ----------
    const mails: [string, string, string, string, string, 'alta' | 'media' | 'baja', boolean, number, string | null][] = [
      ['Laura (ejemplo)', 'laura@example.com', 'Propuesta de colaboración', 'Hola Dani, te escribo para proponerte...', 'Propone una colaboración y pide disponibilidad para una llamada esta semana.', 'alta', true, 1, 'Hola Laura:\n\nGracias por tu propuesta. Me interesa conocer más detalles. ¿Te viene bien una llamada el jueves por la tarde?\n\nUn saludo,\nDani'],
      ['Banco Ejemplo', 'avisos@example.org', 'Aviso de cargo pendiente', 'Tienes un cargo pendiente de confirmar...', 'Notifica un cargo pendiente de 23,40 €. No requiere respuesta.', 'media', false, 2, null],
      ['Carlos (ejemplo)', 'carlos@example.com', 'Revisión del documento', '¿Puedes revisar el documento antes del viernes?', 'Pide revisar un documento antes del viernes.', 'alta', true, 4, 'Hola Carlos:\n\nLo reviso y te envío comentarios antes del viernes.\n\nGracias,\nDani'],
      ['Newsletter de ejemplo', 'news@example.net', 'Resumen semanal', 'Las novedades de la semana...', 'Boletín informativo semanal.', 'baja', false, 20, null],
      ['Gimnasio Ejemplo', 'info@example.org', 'Cambio de horario', 'A partir del lunes el horario será...', 'Informa de un cambio de horario a partir del lunes.', 'media', false, 26, null],
    ];
    for (const [fromName, fromAddress, subject, snippet, summary, priority, needsReply, hoursAgo, draft] of mails) {
      const e = r.emails.insert({
        ...demo, fromName, fromAddress, subject, snippet, summary, priority, needsReply,
        receivedAt: new Date(ctx.now().getTime() - hoursAgo * 3600_000).toISOString(),
        starred: false, archived: false, read: hoursAgo > 10, source: 'demo', externalId: null,
      });
      if (draft) r.drafts.insert({ ...demo, emailId: e.id, body: draft, generatedBy: 'demo' });
    }
  });
  ctx.kv.set('demoSeededAt', new Date().toISOString());
}
