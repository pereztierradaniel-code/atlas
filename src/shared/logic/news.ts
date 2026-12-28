// Clasificacion de relevancia economica por palabras clave (determinista).
// No es un juicio editorial: se muestra siempre con sus motivos.

const TOPICS: { label: string; weight: number; terms: string[] }[] = [
  { label: 'Tipos de interés', weight: 30, terms: ['tipos de interes', 'tipo de interes', 'interest rate', 'rate cut', 'rate hike', 'subida de tipos', 'bajada de tipos', 'euribor'] },
  { label: 'Bancos centrales', weight: 25, terms: ['bce', 'ecb', 'banco central', 'central bank', 'federal reserve', 'fed ', 'fomc', 'lagarde', 'powell', 'boe', 'bank of england', 'monetary policy', 'politica monetaria'] },
  { label: 'Inflación', weight: 25, terms: ['inflacion', 'inflation', 'ipc', 'cpi', 'hicp', 'precios al consumo', 'deflation'] },
  { label: 'Empleo', weight: 20, terms: ['empleo', 'paro', 'desempleo', 'unemployment', 'payrolls', 'labour market', 'labor market', 'jobs report'] },
  { label: 'Resultados empresariales', weight: 20, terms: ['resultados', 'beneficio', 'earnings', 'revenue', 'ingresos trimestrales', 'guidance', 'profit'] },
  { label: 'Política fiscal y deuda', weight: 20, terms: ['deuda publica', 'deficit', 'presupuesto', 'bono', 'bond', 'yield', 'prima de riesgo', 'fiscal', 'treasury'] },
  { label: 'Energía y materias primas', weight: 15, terms: ['petroleo', 'oil', 'brent', 'gas natural', 'opec', 'opep', 'commodities', 'materias primas', 'oro', 'gold'] },
  { label: 'Geopolítica', weight: 15, terms: ['aranceles', 'tariff', 'sanciones', 'sanctions', 'guerra', 'conflicto', 'trade war'] },
  { label: 'Riesgo sistémico', weight: 20, terms: ['crisis', 'quiebra', 'default', 'recesion', 'recession', 'financial stability', 'estabilidad financiera', 'contagio'] },
  { label: 'Crecimiento', weight: 10, terms: ['pib', 'gdp', 'crecimiento economico', 'economic growth', 'pmi'] },
];

const normalize = (s: string) =>
  ` ${s
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')} `;

export function economicRelevance(textIn: string): { score: number; reasons: string[] } {
  const t = normalize(textIn);
  const reasons: string[] = [];
  let score = 0;
  for (const topic of TOPICS) {
    if (topic.terms.some((term) => t.includes(term))) {
      reasons.push(topic.label);
      score += topic.weight;
    }
  }
  return { score: Math.min(100, score), reasons };
}
