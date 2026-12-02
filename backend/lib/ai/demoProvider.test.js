/**
 * Simulated AI provider (LLM_PROVIDER=demo): extraction rules, embeddings,
 * provider switching, and a full analysis run through the real pipeline.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DEMO_DELAY_MS = '0';

const demo = require('./demoProvider');
const aiService = require('./aiService');
const { cosineSimilarity } = require('../embeddingService');

const JOB_PROMPT = `JOB TITLE: Python Developer
LOCATION: Nairobi
TYPE: full-time
EMPLOYER-LISTED REQUIRED SKILLS: ["Python","FastAPI"]
EMPLOYER-LISTED EDUCATION: Bachelor's in Computer Science
EMPLOYER-LISTED CERTIFICATIONS: []
MINIMUM EXPERIENCE YEARS: 2

JOB DESCRIPTION:
You will build REST APIs with PostgreSQL. Docker and AWS are a plus. You will maintain CI/CD pipelines.

Extract the structured requirement profile.`;

const CV = `Skills: Python, FastAPI, PostgreSQL, Docker, Git
Senior Python Developer at Acme Ltd, Jan 2020 - Present
Built FastAPI services used by 20k users.
Bachelor of Science in Computer Science, University of Nairobi, 2015 - 2019
AWS Certified Cloud Practitioner
Project: Hiring API - FastAPI and PostgreSQL backend
Languages: English, Kiswahili`;

function withProvider(name, fn) {
  const before = process.env.LLM_PROVIDER;
  process.env.LLM_PROVIDER = name;
  return Promise.resolve(fn()).finally(() => {
    if (before === undefined) delete process.env.LLM_PROVIDER;
    else process.env.LLM_PROVIDER = before;
  });
}

test('routes each pipeline prompt to the matching simulated task', () => {
  assert.equal(demo.route('You extract structured hiring requirements from a job posting.', '').task, 'job_profile');
  assert.equal(demo.route('You extract a structured candidate profile from application documents.', '').task, 'candidate_profile');
  assert.equal(demo.route('You extract facts from certificate and transcript documents for hiring.', '').task, 'supporting_documents');
  assert.equal(demo.route('You are a senior recruitment analyst.', '').task, 'narrative');
  assert.equal(demo.route('anything else', '').task, 'generic');
});

test('job profile splits required and preferred skills from the description', () => {
  const p = demo.simulateJobProfile(JOB_PROMPT);
  for (const s of ['Python', 'FastAPI', 'PostgreSQL', 'REST API']) assert.ok(p.required_skills.includes(s), `required ${s}`);
  assert.ok(p.preferred_skills.includes('Docker'));
  assert.ok(p.preferred_skills.includes('AWS'));
  assert.ok(!p.required_skills.includes('Docker'));
  assert.deepEqual(p.education_requirements[0], "Bachelor's in Computer Science");
  assert.ok(p.experience_requirements.some((e) => /2\+ years/.test(e)));
  assert.ok(p.responsibilities.length >= 1);
});

test('candidate profile extracts only what the CV says', () => {
  const p = demo.simulateCandidateProfile(`APPLICANT ID: RQ-TEST\n\nAPPLICATION TEXT:\n${CV}\n\nExtract the structured candidate profile.`);
  for (const s of ['Python', 'FastAPI', 'PostgreSQL', 'Docker', 'Git']) assert.ok(p.skills.includes(s), `skill ${s}`);
  assert.ok(!p.skills.includes('Java'), 'no invented skills');
  assert.equal(p.candidate.name, null);
  assert.ok(p.education.some((e) => /University of Nairobi/.test(e.institution || e.qualification)));
  assert.ok(p.experience.some((e) => /Python Developer/.test(e.job_title) && /present/i.test(e.end_date)));
  assert.ok(p.certifications.some((c) => /AWS Certified/.test(c)));
  assert.deepEqual(p.languages.sort(), ['English', 'Kiswahili']);
  assert.ok(p.projects.length >= 1);
  for (const e of p.evidence) assert.ok(CV.includes(e.quote.replace(/…$/, '')), `evidence quote is real: ${e.quote}`);
});

test('empty application text gives an empty profile, never invented data', () => {
  const p = demo.simulateCandidateProfile('APPLICATION TEXT:\n(No readable text)\n\nExtract the structured candidate profile.');
  assert.deepEqual(p.skills, []);
  assert.deepEqual(p.experience, []);
});

test('supporting documents read certificates and transcript subjects', () => {
  const prompt = `JOB TITLE: Network Technician
JOB REQUIRED SKILLS: ["Networking","CCNA"]
JOB REQUIRED EDUCATION: Diploma
JOB REQUIRED CERTIFICATIONS: []

CERTIFICATES:
--- Certificate 1 ---
Cisco Networking Academy
Certificate of Completion: CCNA Introduction to Networks
Issued 12 March 2023

TRANSCRIPT:
Kenya Technical Institute
Diploma in Information Technology
Computer Networks A
Database Systems B+
Communication Skills C
GPA: 3.4

Extract certificate and transcript facts. Do not invent grades or claim authenticity.`;
  const out = demo.simulateSupporting(prompt);
  assert.equal(out.certificates.length, 1);
  assert.equal(out.certificates[0].relevant_to_job, true);
  assert.match(out.certificates[0].issuer, /Cisco/);
  assert.equal(out.transcript.gpa, '3.4');
  assert.ok(out.transcript.subjects.some((s) => s.name === 'Computer Networks' && s.grade === 'A'));
  assert.ok(out.transcript.relevant_subjects.includes('Computer Networks'));
});

test('narrative summarises the requirement matches it is given', () => {
  const prompt = `Title: Python Developer
Applicant ID: RQ-ABC12345
REQUIREMENT MATCHES (required gaps count more than preferred gaps; do not auto-reject):
- [REQUIRED] Python: MATCH — Skills: Python, FastAPI
- [REQUIRED] FastAPI: MATCH
- [REQUIRED] Kubernetes: NOT_FOUND
- [PREFERRED] AWS: NOT_FOUND
Documents parsed: Resume`;
  const n = demo.simulateNarrative(prompt);
  assert.match(n.summary, /RQ-ABC12345/);
  assert.match(n.summary, /2 of 4/);
  assert.ok(n.weaknesses.some((w) => /Kubernetes/.test(w)));
  assert.ok(n.strengths.some((s) => /Python/.test(s)));
  assert.ok(['strong_yes', 'yes', 'maybe', 'no'].includes(n.recommendation));
});

test('embeddings: same meaning scores high, unrelated scores low', async () => {
  const { embeddings } = await demo.embeddings({ input: ['ReactJS', 'React', 'Accounting', 'Python developer'] });
  const [reactjs, react, accounting] = embeddings;
  assert.equal(embeddings[0].length, 256);
  assert.ok(cosineSimilarity(reactjs, react) > 0.95, 'alias maps to the same skill');
  assert.ok(cosineSimilarity(react, accounting) < 0.3, 'unrelated skills stay apart');
});

test('aiService switches between ollama and demo from LLM_PROVIDER', async () => {
  await withProvider('demo', async () => {
    assert.equal(aiService.provider, 'demo');
    assert.equal(aiService.isConfigured(), true);
    assert.equal(aiService.isSimulated(), true);
    assert.equal(aiService.getConfig().model, 'recruitiq-sim');
    const h = await aiService.healthCheck();
    assert.equal(h.available, true);
    assert.equal(aiService.publicHealth(h).mode, 'simulated');
  });
  await withProvider('ollama', () => {
    assert.equal(aiService.isSimulated(), false);
    assert.notEqual(aiService.getConfig().model, 'recruitiq-sim');
  });
});

test('full analysis pipeline runs on simulated AI and ranks the stronger CV first', async () => {
  await withProvider('demo', async () => {
    const { runAnalysisJob } = require('../analysisRunner');
    const { rankApplications } = require('../ranker');
    const jobs = new Map();
    const apps = new Map();
    const analyses = [];
    const db = {
      async updateJob(id, patch) { const j = { ...jobs.get(id), ...patch }; jobs.set(id, j); return j; },
      async updateApplication(id, patch) { const a = { ...apps.get(id), ...patch }; apps.set(id, a); return a; },
      async saveAnalysis(record) { analyses.push(record); return record; },
    };
    const job = {
      id: 'job-1',
      title: 'Python Developer',
      description: 'You will build REST APIs with FastAPI and PostgreSQL. Docker is a plus.',
      requiredSkills: ['Python', 'FastAPI', 'PostgreSQL'],
      requiredEducation: "Bachelor's in Computer Science",
      requiredCertifications: [],
      minExperience: 2,
    };
    jobs.set(job.id, job);
    const strong = { id: 'app-strong', jobId: job.id, applicantCode: 'RQ-STRONG01', coverLetter: CV };
    const weak = { id: 'app-weak', jobId: job.id, applicantCode: 'RQ-WEAK0001', coverLetter: 'I am a hard working person with skills in Microsoft Excel and customer service. I worked as a sales clerk in 2023 - 2024.' };
    apps.set(strong.id, strong);
    apps.set(weak.id, weak);

    const steps = [];
    const r1 = await runAnalysisJob({ db, job, application: strong, onStep: async (s) => { steps.push(s); } });
    const r2 = await runAnalysisJob({ db, job, application: weak });

    assert.equal(steps[0], 'PROCESSING_DOCUMENTS');
    assert.equal(steps.at(-1), 'COMPLETED');
    assert.deepEqual(r1.warnings, [], `no warnings: ${r1.warnings.join('; ')}`);
    assert.match(r1.analysis.model_version, /^demo:recruitiq-sim/);
    assert.ok(r1.analysis.ai_summary.includes('RQ-STRONG01'));
    assert.ok(r1.analysis.overall_score > r2.analysis.overall_score, `${r1.analysis.overall_score} > ${r2.analysis.overall_score}`);
    assert.ok(r1.analysis.overall_score >= 68, `strong candidate scores well (${r1.analysis.overall_score})`);
    assert.ok(r2.analysis.overall_score < 48, `weak candidate scores low (${r2.analysis.overall_score})`);
    assert.ok(r1.analysis.semantic_match, 'semantic match computed from simulated embeddings');
    assert.equal(analyses.length, 2);

    const ranked = rankApplications([...apps.values()]);
    assert.equal(ranked[0].id, 'app-strong');
  });
});
