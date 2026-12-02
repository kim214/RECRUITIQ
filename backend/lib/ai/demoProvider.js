/**
 * Simulated AI provider (LLM_PROVIDER=demo).
 *
 * Drop-in replacement for ollamaProvider with the same interface. Instead of
 * calling a language model it reads the real job / application text inside each
 * prompt and builds the same JSON shapes with coded rules, plus deterministic
 * hashed embeddings. The rest of the pipeline (documents, evidence, matching,
 * scoring, ranking, audit) runs unchanged.
 *
 * Built for presentations and environments without an Ollama server: fast,
 * free, deterministic, and it never invents facts that are not in the text.
 */

const MODEL = 'recruitiq-sim';
const EMBEDDING_MODEL = 'recruitiq-sim-embed';
const EMBEDDING_DIMS = 256;

// ─── vocabularies ───────────────────────────────────────────────────────────
const SKILLS = [
  // software
  'JavaScript', 'TypeScript', 'Python', 'Java', 'C#', 'C++', 'PHP', 'Ruby', 'Go', 'Kotlin', 'Swift', 'Dart',
  'React', 'Angular', 'Vue', 'Next.js', 'Node.js', 'Express', 'Django', 'Flask', 'FastAPI', 'Laravel', 'Spring Boot',
  'Flutter', 'React Native', 'HTML', 'CSS', 'Tailwind', 'Bootstrap', 'REST API', 'GraphQL',
  'SQL', 'MySQL', 'PostgreSQL', 'MongoDB', 'Firebase', 'Supabase', 'Redis', 'Oracle',
  'Git', 'GitHub', 'Docker', 'Kubernetes', 'Linux', 'AWS', 'Azure', 'Google Cloud', 'CI/CD', 'DevOps',
  'Machine Learning', 'Data Analysis', 'Data Science', 'Power BI', 'Tableau', 'Pandas', 'TensorFlow',
  'Figma', 'UI/UX', 'Agile', 'Scrum', 'Testing', 'Cybersecurity',
  // ICT support / networking
  'Networking', 'CCNA', 'TCP/IP', 'Active Directory', 'Windows Server', 'Hardware Maintenance',
  'Troubleshooting', 'Technical Support', 'Help Desk', 'System Administration', 'Database Management',
  'Computer Maintenance', 'Printer Configuration', 'LAN', 'WAN', 'Virtualization',
  // office / business
  'Microsoft Office', 'Microsoft Excel', 'Microsoft Word', 'PowerPoint', 'Google Workspace',
  'Accounting', 'QuickBooks', 'Sage', 'Bookkeeping', 'Financial Reporting', 'Auditing', 'Payroll',
  'Customer Service', 'Sales', 'Marketing', 'Digital Marketing', 'SEO', 'Social Media',
  'Content Writing', 'Project Management', 'Procurement', 'Supply Chain', 'Human Resources',
  'Recruitment', 'Data Entry', 'Records Management', 'Report Writing', 'Research',
  // soft skills
  'Communication', 'Teamwork', 'Leadership', 'Problem Solving', 'Time Management', 'Attention to Detail',
];

const ALIASES = {
  'javascript': ['js', 'es6'],
  'typescript': ['ts'],
  'node.js': ['nodejs', 'node js', 'node'],
  'react': ['reactjs', 'react.js'],
  'vue': ['vuejs', 'vue.js'],
  'next.js': ['nextjs'],
  'postgresql': ['postgres'],
  'mongodb': ['mongo'],
  'google cloud': ['gcp'],
  'aws': ['amazon web services'],
  'microsoft office': ['ms office', 'office suite'],
  'microsoft excel': ['excel', 'ms excel'],
  'microsoft word': ['ms word'],
  'ui/ux': ['ui ux', 'ux design', 'ui design', 'user experience'],
  'rest api': ['restful', 'rest apis', 'apis'],
  'machine learning': ['ml'],
  'technical support': ['tech support', 'it support', 'ict support'],
  'troubleshooting': ['troubleshoot'],
  'networking': ['network administration', 'computer networks', 'networks'],
  'human resources': ['hr'],
  'search engine optimization': ['seo'],
  'customer service': ['customer care', 'customer support'],
  'communication': ['communication skills'],
  'teamwork': ['team player', 'team work'],
  'ci/cd': ['continuous integration'],
};

const LANGUAGES = ['English', 'Kiswahili', 'Swahili', 'French', 'German', 'Spanish', 'Arabic', 'Chinese', 'Mandarin', 'Portuguese'];
const ROLE_WORDS = /\b(developer|engineer|assistant|intern|internship|attach(?:e|é)|officer|manager|analyst|technician|administrator|consultant|designer|accountant|clerk|coordinator|lead|specialist|teacher|tutor|lecturer|supervisor|director|associate|representative|volunteer)\b/i;
const INSTITUTION_WORDS = /\b(university|college|institute|polytechnic|academy|school|tvet)\b/i;
const QUAL_WORDS = /\b(ph\.?\s?d|doctorate|master'?s?|msc|m\.sc|mba|bachelor'?s?|b\.?sc|b\.?a\.?|b\.?com|bbit|degree|higher diploma|diploma|certificate|kcse|k\.c\.s\.e|kcpe|a-?level|o-?level|high school)\b/i;
const CERT_WORDS = /\b(certified|certification|certificate in|certificate of|ccna|comptia|aws certified|azure fundamentals|google certified|pmp|cpa|acca|cisco|itil|prince2)\b/i;
const PREFERRED_CUES = /\b(preferred|nice to have|nice-to-have|a plus|an added advantage|added advantage|advantage|bonus|desirable|optional|ideally)\b/i;
const MONTHS = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DATE_RANGE = new RegExp(`((?:${MONTHS}\\.?\\s+)?(?:19|20)\\d{2})\\s*(?:-|–|—|to)\\s*((?:${MONTHS}\\.?\\s+)?(?:19|20)\\d{2}|present|current|now|date)`, 'i');

// ─── helpers ────────────────────────────────────────────────────────────────
function escapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function termRegex(term) {
  // word-ish boundaries that also work for terms like C#, C++, Node.js, UI/UX
  return new RegExp(`(^|[^a-z0-9+#])${escapeRegex(term.toLowerCase())}(?=$|[^a-z0-9+#])`, 'i');
}

function mentions(text, term) {
  if (!term) return false;
  const lower = String(text || '').toLowerCase();
  if (termRegex(term).test(lower)) return true;
  const alias = ALIASES[term.toLowerCase()] || [];
  return alias.some((a) => termRegex(a).test(lower));
}

function lines(text) {
  return String(text || '')
    .split(/\r?\n|•|·|•/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

function sentences(text) {
  return String(text || '')
    .split(/(?<=[.!?])\s+|\r?\n|•|•/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length > 3);
}

function uniq(list) {
  const seen = new Set();
  return list.filter((item) => {
    const key = String(item || '').toLowerCase().trim();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function lineContaining(text, term) {
  return lines(text).find((l) => mentions(l, term)) || null;
}

function quote(line, max = 160) {
  const clean = String(line || '').replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function between(prompt, startLabel, endLabels = []) {
  const start = prompt.indexOf(startLabel);
  if (start === -1) return '';
  let body = prompt.slice(start + startLabel.length);
  let cut = body.length;
  for (const end of endLabels) {
    const idx = body.indexOf(end);
    if (idx !== -1 && idx < cut) cut = idx;
  }
  body = body.slice(0, cut);
  return body.trim();
}

function fieldLine(prompt, label) {
  const m = prompt.match(new RegExp(`^${escapeRegex(label)}\\s*(.*)$`, 'mi'));
  return m ? m[1].trim() : '';
}

function jsonField(prompt, label) {
  const raw = fieldLine(prompt, label);
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function findSkills(text) {
  return SKILLS.filter((skill) => mentions(text, skill));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function delayMs() {
  const n = Number(process.env.DEMO_DELAY_MS);
  return Number.isFinite(n) && n >= 0 ? n : 600;
}

// ─── simulated extraction tasks ─────────────────────────────────────────────
function simulateJobProfile(prompt) {
  const employerSkills = jsonField(prompt, 'EMPLOYER-LISTED REQUIRED SKILLS:');
  const employerCerts = jsonField(prompt, 'EMPLOYER-LISTED CERTIFICATIONS:');
  const education = fieldLine(prompt, 'EMPLOYER-LISTED EDUCATION:');
  const years = Number(fieldLine(prompt, 'MINIMUM EXPERIENCE YEARS:')) || 0;
  const description = between(prompt, 'JOB DESCRIPTION:', ['\nExtract the structured requirement profile']);

  const preferred = [];
  const required = [...employerSkills];
  for (const sentence of sentences(description)) {
    const found = findSkills(sentence);
    if (!found.length) continue;
    if (PREFERRED_CUES.test(sentence)) preferred.push(...found);
    else required.push(...found);
  }
  const requiredUnique = uniq(required);
  const requiredSet = new Set(requiredUnique.map((s) => s.toLowerCase()));

  const responsibilities = uniq(sentences(description)
    .filter((s) => /\b(responsib|will |duties|manage|develop|maintain|support|prepare|ensure|assist|coordinate|design|build|install|configure|handle|provide)\b/i.test(s))
    .map((s) => quote(s.replace(/^[-*\d.)\s]+/, ''), 140)))
    .slice(0, 6);

  const experience = uniq([
    ...(years > 0 ? [`${years}+ years of relevant experience`] : []),
    ...sentences(description).filter((s) => /\d+\+?\s*(years?|yrs?)/i.test(s)).map((s) => quote(s, 120)),
  ]).slice(0, 4);

  const educationReqs = uniq([
    ...(education && !/^none$/i.test(education) ? [education] : []),
    ...sentences(description).filter((s) => QUAL_WORDS.test(s) && !CERT_WORDS.test(s)).map((s) => quote(s, 120)),
  ]).slice(0, 3);

  const certs = uniq([
    ...employerCerts,
    ...sentences(description).filter((s) => CERT_WORDS.test(s)).map((s) => quote(s, 100)),
  ]).slice(0, 5);

  const other = uniq(sentences(description)
    .filter((s) => /\b(driving licen[cs]e|willing to travel|availability|available to start|fluent|languages?)\b/i.test(s))
    .map((s) => quote(s, 120))).slice(0, 4);

  return {
    required_skills: requiredUnique.slice(0, 20),
    preferred_skills: uniq(preferred).filter((s) => !requiredSet.has(s.toLowerCase())).slice(0, 12),
    education_requirements: educationReqs,
    experience_requirements: experience,
    certifications: certs,
    responsibilities,
    other_requirements: other,
  };
}

function simulateCandidateProfile(prompt) {
  const text = between(prompt, 'APPLICATION TEXT:', ['\nExtract the structured candidate profile']);
  if (!text || /^\(No readable text\)$/.test(text)) {
    return { candidate: { name: null }, education: [], qualifications: [], skills: [], experience: [], projects: [], certifications: [], languages: [], evidence: [] };
  }
  const all = lines(text);

  const skills = findSkills(text);

  const education = [];
  all.forEach((line, i) => {
    if (!QUAL_WORDS.test(line) || CERT_WORDS.test(line) || line.length > 200) return;
    const near = [all[i - 1], line, all[i + 1]].filter(Boolean);
    const institution = near.find((l) => INSTITUTION_WORDS.test(l)) || null;
    const dates = near.map((l) => (l.match(DATE_RANGE) || [])[0]).find(Boolean)
      || (line.match(/\b(19|20)\d{2}\b/) || [])[0] || null;
    const fieldMatches = [...line.matchAll(/\bin\s+([A-Z][A-Za-z &]+?)(?=[,.(]|$| from| at)/g)];
    const field = fieldMatches.length ? fieldMatches[fieldMatches.length - 1][1] : null;
    const instPart = institution ? (institution.split(/,\s*/).find((part) => INSTITUTION_WORDS.test(part)) || institution) : null;
    education.push({
      institution: instPart ? quote(instPart, 100) : null,
      qualification: quote(line, 120),
      field: field ? field.trim() : null,
      dates,
    });
  });

  const experience = [];
  all.forEach((line, i) => {
    const range = line.match(DATE_RANGE);
    const titleLine = ROLE_WORDS.test(line) ? line : (range && ROLE_WORDS.test(all[i - 1] || '') ? all[i - 1] : null);
    if (!titleLine || !range || QUAL_WORDS.test(titleLine)) return;
    const parts = titleLine.replace(DATE_RANGE, '').split(/\s+(?:at|@|-|–|—|,|\|)\s+/).map((p) => p.trim()).filter(Boolean);
    experience.push({
      job_title: quote(parts[0] || titleLine, 80),
      employer: parts[1] ? quote(parts[1].replace(/[,;|]+$/, ''), 80) : null,
      start_date: range[1],
      end_date: range[2],
      highlights: all[i + 1] && !DATE_RANGE.test(all[i + 1]) ? quote(all[i + 1], 200) : null,
    });
  });

  const projects = all
    .filter((l) => /\bproject\b/i.test(l) && l.length > 12 && l.length < 220 && !/^projects?:?$/i.test(l))
    .slice(0, 5)
    .map((l) => ({
      name: quote(l.split(/[:\-–—]/)[0], 80),
      description: quote(l, 200),
      technologies: findSkills(l).slice(0, 6),
    }));

  const certifications = uniq(all.filter((l) => CERT_WORDS.test(l) && l.length < 160).map((l) => quote(l, 120))).slice(0, 8);
  const qualifications = uniq(education.map((e) => e.qualification)).slice(0, 6);
  const languages = LANGUAGES.filter((lang) => termRegex(lang).test(text.toLowerCase()));

  const evidence = [
    ...skills.slice(0, 6).map((s) => ({ field: 'skills', quote: quote(lineContaining(text, s)) })),
    ...education.slice(0, 2).map((e) => ({ field: 'education', quote: e.qualification })),
    ...experience.slice(0, 2).map((e) => ({ field: 'experience', quote: e.job_title })),
  ].filter((e) => e.quote);

  return {
    candidate: { name: null }, // never extracted: the platform shows applicant codes, not names
    education: education.slice(0, 6),
    qualifications,
    skills,
    experience: experience.slice(0, 8),
    projects,
    certifications,
    languages,
    evidence,
  };
}

function simulateSupporting(prompt) {
  const requiredSkills = jsonField(prompt, 'JOB REQUIRED SKILLS:');
  const title = fieldLine(prompt, 'JOB TITLE:');
  const certSection = between(prompt, 'CERTIFICATES:', ['\nTRANSCRIPT:']);
  const transcriptText = between(prompt, 'TRANSCRIPT:', ['\nExtract certificate and transcript facts']);
  const jobWords = uniq([...requiredSkills, ...title.split(/\s+/).filter((w) => w.length > 3)]);

  const certificates = [];
  if (certSection && !/^\(No readable certificate text\)$/.test(certSection)) {
    const blocks = certSection.split(/^---\s*.+?\s*---$/m).map((b) => b.trim()).filter(Boolean);
    for (const block of blocks.slice(0, 8)) {
      const bl = lines(block);
      const name = bl.find((l) => CERT_WORDS.test(l) || /\b(diploma|award|completion|achievement)\b/i.test(l)) || bl[0] || null;
      const issuer = bl.find((l) => INSTITUTION_WORDS.test(l) || /\b(cisco|microsoft|google|amazon|coursera|udemy|alison|oracle|ibm|comptia)\b/i.test(l)) || null;
      const date = (block.match(new RegExp(`\\b(?:\\d{1,2}(?:st|nd|rd|th)?\\s+)?${MONTHS}\\.?\\s+(?:19|20)\\d{2}\\b|\\b\\d{1,2}[/-]\\d{1,2}[/-](?:19|20)?\\d{2}\\b`, 'i')) || [])[0] || null;
      const number = (block.match(/\b(?:no\.?|number|id|serial)[:\s#]*([A-Z0-9-]{5,})/i) || [])[1] || null;
      const hits = jobWords.filter((w) => mentions(block, w));
      certificates.push({
        certificate: name ? quote(name, 120) : null,
        issuer: issuer ? quote(issuer, 100) : null,
        candidate_name: null,
        issue_date: date,
        expiry_date: null,
        certificate_number: number,
        relevant_domain: findSkills(block)[0] || null,
        relevance_reason: hits.length ? `Mentions ${hits.slice(0, 3).join(', ')}, which the job asks for.` : 'No direct overlap with the listed job requirements.',
        relevant_to_job: hits.length > 0,
      });
    }
  }

  let transcript = null;
  if (transcriptText && !/^\(No readable transcript text\)$/.test(transcriptText)) {
    const tl = lines(transcriptText);
    const subjects = [];
    for (const l of tl) {
      const m = l.match(/^(?:[A-Z]{2,5}\s?\d{3,4}\s+)?([A-Za-z][A-Za-z &,()\-/]{3,70}?)\s+([A-F][+-]?|\d{2,3}(?:\.\d+)?%?)$/);
      if (m && !/\b(total|grade|mean|average|gpa|name|reg)\b/i.test(m[1])) subjects.push({ name: m[1].trim(), grade: m[2] });
      if (subjects.length >= 25) break;
    }
    transcript = {
      institution: quote(tl.find((l) => INSTITUTION_WORDS.test(l)) || '', 100) || null,
      qualification: quote(tl.find((l) => QUAL_WORDS.test(l)) || '', 120) || null,
      subjects,
      gpa: (transcriptText.match(/\b(?:gpa|cgpa|mean grade)[:\s]*([0-9.]+|[A-E][+-]?)/i) || [])[1] || null,
      classification: (transcriptText.match(/\b(first class(?: honours)?|second class upper|second class lower|upper second|lower second|distinction|credit|pass)\b/i) || [])[1] || null,
      relevant_subjects: subjects
        .filter((s) => jobWords.some((w) => mentions(s.name, w)) || findSkills(s.name).length)
        .map((s) => s.name)
        .slice(0, 8),
    };
  }

  return { certificates, transcript };
}

function simulateNarrative(prompt) {
  const code = fieldLine(prompt, 'Applicant ID:') || 'The candidate';
  const title = fieldLine(prompt, 'Title:') || 'this role';
  const matchLines = between(prompt, 'REQUIREMENT MATCHES', ['\nDocuments parsed', '\nNo documents could be parsed', '\nAPPLICATION TEXT'])
    .split('\n').filter((l) => l.trim().startsWith('- ['));
  const parse = (l) => {
    const m = l.match(/^- \[(REQUIRED|PREFERRED)\]\s+(.+?):\s+(MATCH|PARTIAL_MATCH|NOT_FOUND|UNCLEAR)(?:\s+—\s+(.*))?$/);
    return m ? { priority: m[1], requirement: m[2], status: m[3], evidence: m[4] } : null;
  };
  const items = matchLines.map(parse).filter(Boolean);
  const met = items.filter((i) => i.status === 'MATCH');
  const partial = items.filter((i) => i.status === 'PARTIAL_MATCH');
  const missingRequired = items.filter((i) => i.priority === 'REQUIRED' && (i.status === 'NOT_FOUND' || i.status === 'UNCLEAR'));
  const missingPreferred = items.filter((i) => i.priority === 'PREFERRED' && i.status === 'NOT_FOUND');
  const docs = fieldLine(prompt, 'Documents parsed:');

  const ratio = items.length ? (met.length + partial.length * 0.5) / items.length : 0;
  const recommendation = ratio >= 0.8 ? 'strong_yes' : ratio >= 0.6 ? 'yes' : ratio >= 0.4 ? 'maybe' : 'no';

  const summaryParts = [
    `${code} was assessed for ${title}${docs ? ` using ${docs}` : ''}.`,
    items.length
      ? `The documents show evidence for ${met.length} of ${items.length} requirements${partial.length ? `, with partial evidence for ${partial.length} more` : ''}.`
      : 'No structured requirements were available, so the assessment relies on the application text.',
    missingRequired.length
      ? `Key gaps: ${missingRequired.slice(0, 3).map((i) => i.requirement).join(', ')}.`
      : 'All required items have at least some supporting evidence.',
  ];

  const strengths = [
    ...met.slice(0, 4).map((i) => `${i.requirement} is evidenced in the documents${i.evidence ? `: "${quote(i.evidence, 90)}"` : ''}`),
    ...partial.slice(0, 1).map((i) => `Related experience with ${i.requirement}`),
  ];
  const weaknesses = [
    ...missingRequired.slice(0, 4).map((i) => `No clear evidence of the required ${i.requirement}`),
    ...missingPreferred.slice(0, 2).map((i) => `Preferred: ${i.requirement} not mentioned`),
  ];
  if (/Documents failed to read:/.test(prompt)) weaknesses.push('Some uploaded documents could not be read; upload text-based PDF or Word files');

  return {
    summary: summaryParts.join(' '),
    strengths: strengths.length ? strengths : ['Review the application documents for additional context'],
    weaknesses: weaknesses.length ? weaknesses : ['No major gaps identified from the available documents'],
    recommendation,
  };
}

function simulateGeneric(prompt) {
  const m = String(prompt || '').match(/\{[\s\S]*\}/);
  if (m) {
    try { return JSON.parse(m[0]); } catch { /* fall through */ }
  }
  return { ok: true, service: 'recruitiq', simulated: true };
}

function route(system, prompt) {
  const s = String(system || '');
  if (/structured hiring requirements from a job posting/i.test(s)) return { task: 'job_profile', run: () => simulateJobProfile(prompt) };
  if (/structured candidate profile/i.test(s)) return { task: 'candidate_profile', run: () => simulateCandidateProfile(prompt) };
  if (/certificate and transcript/i.test(s)) return { task: 'supporting_documents', run: () => simulateSupporting(prompt) };
  if (/recruitment analyst/i.test(s)) return { task: 'narrative', run: () => simulateNarrative(prompt) };
  return { task: 'generic', run: () => simulateGeneric(prompt) };
}

// ─── embeddings: hashed bag of words + character trigrams ──────────────────
function canonicalTokens(text) {
  let lower = ` ${String(text || '').toLowerCase()} `;
  for (const [canonical, aliases] of Object.entries(ALIASES)) {
    for (const alias of aliases) {
      lower = lower.replace(new RegExp(`(^|[^a-z0-9+#])${escapeRegex(alias)}(?=$|[^a-z0-9+#])`, 'g'), `$1${canonical}`);
    }
  }
  return lower.split(/[^a-z0-9+#.]+/).map((t) => t.replace(/^\.+|\.+$/g, '')).filter((t) => t.length > 1);
}

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const STOP = new Set(['and', 'the', 'with', 'for', 'of', 'in', 'to', 'a', 'an', 'or', 'on', 'at', 'years', 'year', 'experience', 'skills', 'skill', 'knowledge', 'strong', 'good', 'ability']);

function embedText(text) {
  const vec = new Array(EMBEDDING_DIMS).fill(0);
  const tokens = canonicalTokens(text).filter((t) => !STOP.has(t));
  for (const token of tokens) {
    vec[hash(`w:${token}`) % EMBEDDING_DIMS] += 1;
    const padded = `^${token}$`;
    for (let i = 0; i < padded.length - 2; i += 1) {
      vec[hash(`g:${padded.slice(i, i + 3)}`) % EMBEDDING_DIMS] += 0.35;
    }
  }
  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0));
  return norm ? vec.map((v) => Number((v / norm).toFixed(6))) : vec;
}

// ─── provider interface (mirrors ollamaProvider) ───────────────────────────
function getConfig() {
  return {
    baseUrl: 'simulated',
    model: MODEL,
    fallbackModel: '',
    embeddingModel: EMBEDDING_MODEL,
    timeoutMs: 0,
    primaryTimeoutMs: 0,
    healthTimeoutMs: 0,
    keepAlive: '0',
    numCtx: 0,
    hasApiKey: false,
    simulated: true,
  };
}

async function generate({ prompt, system } = {}) {
  if (!prompt) throw new Error('Simulated generate() requires a prompt');
  await sleep(delayMs());
  const { task, run } = route(system, prompt);
  const parsed = run();
  console.log(`[ai-sim] ${task} ${prompt.length} chars`);
  return { content: JSON.stringify(parsed), model: MODEL, raw: { simulated: true, task } };
}

async function generateWithFallback(opts = {}) {
  return generate(opts);
}

async function structuredOutput(opts = {}) {
  const result = await generate(opts);
  return { ...result, parsed: JSON.parse(result.content) };
}

async function embeddings({ input } = {}) {
  const text = Array.isArray(input) ? input : [input];
  if (!text.length || text.some((t) => t == null || String(t).trim() === '')) {
    throw new Error('Simulated embeddings() requires non-empty input');
  }
  await sleep(Math.min(150, delayMs()));
  return { model: EMBEDDING_MODEL, embeddings: text.map((t) => embedText(t)) };
}

async function healthCheck() {
  return {
    available: true,
    provider: 'demo',
    baseUrl: 'simulated',
    model: MODEL,
    fallbackModel: '',
    embeddingModel: EMBEDDING_MODEL,
    embeddingAvailable: true,
    primaryAvailable: true,
    fallbackAvailable: true,
    installedModels: [MODEL, EMBEDDING_MODEL],
    timeoutMs: 0,
    hasApiKey: false,
    mode: 'simulated',
  };
}

async function warmupModels() {
  console.log('[ai-sim] simulated AI mode active — no model server needed');
}

function publicHealth(health) {
  return {
    available: Boolean(health?.available ?? true),
    provider: 'demo',
    model: MODEL,
    fallbackModel: null,
    embeddingModel: EMBEDDING_MODEL,
    embeddingAvailable: true,
    primaryAvailable: true,
    fallbackAvailable: true,
    mode: 'simulated',
  };
}

module.exports = {
  MODEL,
  EMBEDDING_MODEL,
  getConfig,
  generate,
  generateWithFallback,
  structuredOutput,
  embeddings,
  healthCheck,
  warmupModels,
  publicHealth,
  // exported for tests
  simulateJobProfile,
  simulateCandidateProfile,
  simulateSupporting,
  simulateNarrative,
  embedText,
  route,
};
