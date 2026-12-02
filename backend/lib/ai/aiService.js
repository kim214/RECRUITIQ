/**
 * RecruitIQ AI service — picks the provider from LLM_PROVIDER on every call.
 *   ollama (default) → real models on the Ollama server (GCP VM or local)
 *   demo             → simulated AI: coded extraction + hashed embeddings, no server
 * Call this from the backend. Do not import from client code.
 */

const ollama = require('./ollamaProvider');
const demo = require('./demoProvider');

function providerName() {
  const raw = String(process.env.LLM_PROVIDER || 'ollama').trim().toLowerCase();
  return ['demo', 'simulated', 'sim', 'mock'].includes(raw) ? 'demo' : raw;
}

function active() {
  return providerName() === 'demo' ? demo : ollama;
}

function isSimulated() {
  return providerName() === 'demo';
}

function isConfigured() {
  const name = providerName();
  return name === 'ollama' || name === 'demo';
}

const aiService = {
  get provider() {
    return providerName();
  },
  isConfigured,
  isSimulated,
  getConfig: () => active().getConfig(),
  generate: (opts) => active().generate(opts),
  generateWithFallback: (opts) => active().generateWithFallback(opts),
  structuredOutput: (opts) => active().structuredOutput(opts),
  embeddings: (opts) => active().embeddings(opts),
  healthCheck: () => active().healthCheck(),
  warmupModels: () => active().warmupModels(),
  publicHealth: (health) => active().publicHealth(health),
};

module.exports = aiService;
