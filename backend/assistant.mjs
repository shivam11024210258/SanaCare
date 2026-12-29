const key = process.env.OPENAI_API_KEY?.trim();
const model = process.env.OPENAI_MODEL?.trim() || 'gpt-6.3-astra';
export const aiEnabled = Boolean(key);

const urgentSymptoms = /\b(?:can(?:not|'t) breathe|trouble breathing|difficulty breathing|severe bleeding|bleeding (?:won't|will not) stop|unresponsive)\b/i;
const emergencyMessage = 'If this is happening now, call your local emergency number immediately. Do not wait for a chat response.';
const guidance = 'Write in plain language. Help the user document what they noticed and prepare questions for a qualified clinician. Do not diagnose, estimate severity, suggest medicines or doses, give treatment instructions, or tell the user that it is safe to delay care. If they describe a possible emergency, tell them to contact local emergency services immediately. Give a short answer with clear spacing.';

export async function answer({ message, history, image, mode, sendToAI }) {
  if (urgentSymptoms.test(message)) {
    return { text: emergencyMessage, source: 'Emergency guidance' };
  }

  if (!aiEnabled || !sendToAI) {
    if (mode === 'photo') {
      return {
        text: 'Your photo stays in the browser in local mode. To prepare a note for a clinician, add when the injury happened, what caused it, and what has changed since then.',
        source: 'Local guide',
      };
    }
    if (mode === 'chat') {
      const q = message.toLowerCase();
      if (/water|drink|hydrat/.test(q)) return { text: 'To log water, open Home and choose Log a glass of water in Today’s Health Plan.', source: 'Local guide' };
      if (/sleep|chart|trend/.test(q)) return { text: 'Open Home, find Trends, and select Sleep from the Metric menu. To record sleep, open Assessment.', source: 'Local guide' };
      if (/meal|food|diet/.test(q)) return { text: 'Open Diet Plan from Quick actions to plan or log a meal.', source: 'Local guide' };
      if (/weight|measurement/.test(q)) return { text: 'Open Assessment to record or update your measurements.', source: 'Local guide' };
      return { text: 'I can help you find water, sleep, meals, measurements and trends in SanaCare. Ask about one of those, or use Symptom Check to prepare a note for a clinician.', source: 'Local guide' };
    }
    return {
      text: 'You can use this structure for your note:\n\n• When did it start?\n• Where do you feel it?\n• What has changed since it started?\n• What do you want to ask your clinician?',
      source: 'Local guide',
    };
  }

  const instructions = mode === 'photo'
    ? guidance + ' Describe only visible, non-diagnostic details such as the apparent location and appearance. State what the photo cannot show. If no injury is visible or the image is unclear, say so.'
    : guidance;
  const content = [{ type: 'input_text', text: message || 'Describe what is visible for a note to a clinician.' }];
  if (image) content.push({ type: 'input_image', image_url: image, detail: 'auto' });

  const response = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model, instructions, store: false,
      input: [...history, { role: 'user', content }],
      max_output_tokens: 700,
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Provider returned HTTP ${response.status}`);

  const body = await response.json();
  const text = body.output?.flatMap(item => item.content ?? [])
    .map(part => part.type === 'output_text' ? part.text : part.refusal)
    .filter(Boolean).join('\n').trim();
  if (!text) throw new Error('Provider returned no text');
  return { text, source: 'OpenAI' };
}
