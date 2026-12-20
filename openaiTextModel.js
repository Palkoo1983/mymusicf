// Replace only the model IDs in the announced January 14, 2027 shutdown.
const LUNA = 'gpt-6-luna';
const sunset = new Set([
  'gpt-4o', 'gpt-4o-2024-08-06', 'gpt-4o-2024-11-20',
  'gpt-4o-mini', 'gpt-4o-mini-2024-07-18',
  'gpt-4.1', 'gpt-4.1-2025-04-14',
  'gpt-4.1-mini', 'gpt-4.1-mini-2025-04-14',
]);

export function chatCompletionModel(configured) {
  const name = configured?.trim();
  const model = !name || sunset.has(name) ? LUNA : name;
  return model === LUNA ? { model, reasoning_effort: 'none' } : { model };
}
