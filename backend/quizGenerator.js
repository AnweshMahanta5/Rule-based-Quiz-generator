// backend/quizGenerator.js
// Improved generator: prefer definition/assertion sentences; filter lists, captions, fragments.
// Requires: pdf-parse, compromise, natural

const fs = require('fs');
const pdfParse = require('pdf-parse');
const nlp = require('compromise');
const natural = require('natural');

const DEFAULT_MAX_QUESTIONS = 12;
const MIN_SENTENCE_LEN = 35;
const MAX_SENTENCE_LEN = 450;

const ANSWER_BLACKLIST = new Set([
  'therefore','adding','figure','fig','activity','learn','learned','learns',
  'thank','sir','chapter','keywords','unit','exercise','note','etc','eg','ie'
]);
const STOPWORDS = new Set(['the','and','a','an','in','on','for','to','of','by','with','is','are','was','were','be','has','have','this','that','these','those']);

function cleanText(t){
  return (t||'').replace(/\r\n/g,'\n').replace(/\t/g,' ').replace(/\u00A0/g,' ').replace(/\s+/g,' ').trim();
}

function prefilterText(text){
  if(!text) return '';
  let t = text;
  // remove KEYWORDS blocks
  t = t.replace(/\bKEYWORDS\b[\s\S]*?(?=\b[A-Z][a-z]|\n\n|Introduction|INTRODUCTION)/gi,'');
  // remove page header lines like "25 CROP ... 13"
  t = t.replace(/^\s*\d+\s+[A-Z\s]{3,}\s*\d+\s*$/gm,'');
  // remove long uppercase headings
  t = t.replace(/\b([A-Z]{3,}\s){2,}[A-Z]{3,}\b/g,' ');
  // remove stray non-ascii
  t = t.replace(/[^\x00-\x7F]/g,' ');
  // remove repeated small artifacts
  t = t.replace(/\bWHA\b/gi,' ');
  t = t.replace(/\s{2,}/g,' ');
  if(t.length > 100000) t = t.slice(0,100000);
  return t.trim();
}

function splitToSentences(text){
  try{
    const doc = nlp(text);
    return doc.sentences().out('array').map(s=>s.trim()).filter(Boolean);
  }catch(e){
    return text.split(/[.?!\n]+/).map(s=>s.trim()).filter(Boolean);
  }
}

function looksLikeListOrCaption(s){
  // contains (i), (ii), a), 1., Fig, Figure, ":", many short all-caps tokens, or is mostly numbers/uppercase
  if(/\bfig(ure)?\b/i.test(s)) return true;
  if(/\(\s*[ivx0-9]+\s*\)/i.test(s) || /[0-9]+\s*[.)]/.test(s)) return true;
  if(/^[A-Z0-9\s\-:,]{10,}$/.test(s) && /[A-Z]{2,}/.test(s)) return true;
  if(/\b(?:Activity|Exercise|Answer|Note|Example|Fig|Figure|Table)\b/i.test(s)) return true;
  // too many commas (likely a list)
  const commaRatio = (s.match(/,/g)||[]).length / Math.max(1,s.length);
  if((s.match(/,/g)||[]).length > 5 || commaRatio > 0.06) return true;
  // bracket content like [a], (a)
  if(/\[[^\]]{1,60}\]/.test(s) || /\([a-z0-9]\)/i.test(s)) return true;
  // speaker/dialogue like "Himanshu:" or multiple colons
  if(/^[A-Z][a-z]+:/.test(s) || (s.match(/:/g)||[]).length > 1) return true;
  return false;
}

function isDefinitionSentence(s){
  // Patterns which often signal a definitional sentence
  const patt = [
    /\bis called\b/i,
    /\bare called\b/i,
    /\bis the process of\b/i,
    /\bis (?:defined as|a|an|the)\b/i,
    /\brefers to\b/i,
    /\bconsists of\b/i,
    /\bis used to\b/i,
    /\bhelps in\b/i,
    /\bis known as\b/i,
    /\bmeans\b/i
  ];
  return patt.some(r => r.test(s));
}

function extractNounPhrases(sentence){
  try{
    const doc = nlp(sentence);
    const phrases = doc.nouns().phrases().out('array') || [];
    const nouns = doc.nouns().out('array') || [];
    const merged = Array.from(new Set([...phrases, ...nouns])).filter(Boolean);
    // prefer longer/phrase forms
    merged.sort((a,b)=> b.length - a.length);
    return merged;
  }catch(e){
    return [];
  }
}

function validAnswerCandidate(token){
  if(!token) return false;
  const t = token.toString().trim();
  if(t.length < 3) return false;
  const low = t.toLowerCase();
  if(STOPWORDS.has(low) || ANSWER_BLACKLIST.has(low)) return false;
  // avoid single punctuation or weird tokens
  if(!/[a-zA-Z]/.test(t)) return false;
  // avoid single short words like "just", "therefore"
  if(t.length <= 4 && /^[a-z]+$/.test(t)) {
    if(['just','also','then','when','only','very','that','this'].includes(low)) return false;
  }
  return true;
}

// Try to extract an answer from definition patterns e.g. "X is Y" -> choose Y
function extractFromDefinition(sentence){
  // common definitional forms
  const defPatterns = [
    /\b(?:is called|is known as|is the process of|is defined as|is a|is an|is the|are called|are the process of|are defined as)\b\s*(.+?)(?:[.;,]|\s*$)/i,
    /\b(?:refers to|means|consists of|includes|involves)\b\s*(.+?)(?:[.;,]|\s*$)/i
  ];
  for(const p of defPatterns){
    const m = sentence.match(p);
    if(m && m[1]) {
      const candidate = m[1].trim().split(/;|,|\.|\n/)[0].trim();
      // strip trailing words like "that", "which"
      const cleaned = candidate.replace(/\b(which|that|who)\b.*$/i,'').trim();
      if(validAnswerCandidate(cleaned)) return cleaned;
    }
  }
  return null;
}

function chooseAnswerCandidate(sentence, docPool){
  // 1) prefer explicit definition extraction
  const def = extractFromDefinition(sentence);
  if(def) return def;

  // 2) prefer nouns/phrases
  const phrases = extractNounPhrases(sentence);
  for(const ph of phrases){
    if(validAnswerCandidate(ph)) return ph;
  }

  // 3) pick a numeric token if meaningful
  const num = sentence.match(/\b\d+(\.\d+)?\b/);
  if(num && num[0].length >= 1) return num[0];

  // 4) fallback: first long word not in stopwords
  const words = sentence.split(/\s+/).filter(w => /^[A-Za-z]/.test(w) && w.length>4);
  for(const w of words){
    if(validAnswerCandidate(w)) return w;
  }
  return null;
}

function generateDistractors(answer, docPool = [], count = 3){
  if(!answer) return [];
  const ansNorm = answer.toString().toLowerCase();
  const chosen = [];

  // use docPool (nouns) sorted by similarity
  const pool = docPool.filter(p => p.toLowerCase() !== ansNorm && validAnswerCandidate(p));
  pool.sort((a,b) => natural.JaroWinklerDistance(b.toLowerCase(), ansNorm) - natural.JaroWinklerDistance(a.toLowerCase(), ansNorm));
  for(const p of pool){
    if(chosen.length>=count) break;
    if(!chosen.includes(p)) chosen.push(p);
  }

  const fallback = ["water","soil","seed","plant","leaf","root","manure","harvest","grain"];
  for(const f of fallback){
    if(chosen.length>=count) break;
    if(!chosen.includes(f) && f.toLowerCase() !== ansNorm) chosen.push(f);
  }
  return Array.from(new Set(chosen)).slice(0,count);
}

function buildQuestionFromSentence(sentence, answer){
  try{
    const esc = answer.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    const re = new RegExp('\\b'+esc+'\\b','i');
    if(re.test(sentence)){
      let q = sentence.replace(re,'_____').trim();
      q = q.replace(/\s{2,}/g,' ');
      if(!q.endsWith('?')) q += '?';
      if(/\bfig(ure)?\b/i.test(q)) return null;
      return q;
    }
  }catch(e){}
  // fallback simple question
  if(answer && typeof answer === 'string' && answer.split(' ').length<=3) return `What is ${answer.split(' ')[0]}?`;
  return null;
}

function makeMCQ(sentence, docPool){
  const answer = chooseAnswerCandidate(sentence, docPool);
  if(!answer) return null;
  const qtext = buildQuestionFromSentence(sentence, answer);
  if(!qtext) return null;

  const distractors = generateDistractors(answer, docPool, 3);
  if(distractors.length === 0) return null;
  let options = [answer, ...distractors].slice(0,4);
  // uniqueness
  options = Array.from(new Set(options.map(x => x.toString())));

  if(options.length < 2) return null;
  // shuffle
  for (let i = options.length -1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [options[i], options[j]] = [options[j], options[i]];
  }
  const ai = options.findIndex(o => o.toString().toLowerCase() === answer.toString().toLowerCase());
  if(ai === -1) return null;

  return {
    type:'mcq',
    question: qtext,
    options,
    answer_index: ai,
    answer_text: options[ai],
    explanation: sentence
  };
}

function makeCloze(sentence){
  const ans = chooseAnswerCandidate(sentence, []);
  if(!ans) return null;
  const q = buildQuestionFromSentence(sentence, ans);
  if(!q) return null;
  return { type:'fill_blank', question:q, answer_text:ans, explanation:sentence };
}

function makeTrueFalsePair(sentence){
  if(!/\b(is|are|was|were|has|have|can|should|may|does|do|will|helps|prevent)\b/i.test(sentence)) return null;
  if(/\bfig(ure)?\b/i.test(sentence) || /\[.*\]/.test(sentence)) return null;
  let falseStmt = sentence;
  if(/\bis\b/i.test(falseStmt)) falseStmt = falseStmt.replace(/\bis\b/i,'is not');
  else if(/\bare\b/i.test(falseStmt)) falseStmt = falseStmt.replace(/\bare\b/i,'are not');
  else{
    const nouns = extractNounPhrases(sentence);
    if(nouns && nouns.length) falseStmt = sentence.replace(new RegExp('\\b'+nouns[0].replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\b','i'),'water');
    else return null;
  }
  return [{type:'true_false',question:sentence,answer:true,explanation:sentence},
          {type:'true_false',question:falseStmt,answer:false,explanation:sentence}];
}

function rankSentences(sentences){
  return sentences.map(s=>{
    const nounCount = extractNounPhrases(s).length;
    const score = s.length + nounCount*30;
    return {s,score};
  }).sort((a,b)=>b.score-a.score).map(x=>x.s);
}

async function generateQuiz(pdfPath, options={}){
  const maxQ = options.maxQuestions || DEFAULT_MAX_QUESTIONS;
  if(!pdfPath || !fs.existsSync(pdfPath)) throw new Error('PDF not found: '+String(pdfPath));
  const raw = fs.readFileSync(pdfPath);
  console.log(`[quizgen] read ${raw.length} bytes from ${pdfPath}`);
  const pdfData = await pdfParse(raw).catch(err => { console.error('[quizgen] pdf parse error',err); throw new Error('Failed to parse PDF: '+err.message); });
  if(!pdfData.text || pdfData.text.trim().length < 40) throw new Error('No selectable text found in PDF. Use OCR or a text PDF.');

  // clean + prefilter
  let text = cleanText(pdfData.text);
  text = prefilterText(text);

  // split sentences then remove obvious junk/list/captions
  let sents = splitToSentences(text).filter(s => !looksLikeListOrCaption(s) && s.length >= MIN_SENTENCE_LEN && s.length <= MAX_SENTENCE_LEN && /[a-zA-Z]/.test(s));
  console.log('[quizgen] sentences after prefilter:', sents.length);

  if(sents.length === 0) throw new Error('No usable sentences after filtering. Try a different PDF page or enable OCR.');

  // build doc noun pool
  const docPool = Array.from(new Set(sents.flatMap(s => extractNounPhrases(s)))).filter(Boolean);

  // prefer definition/assertion sentences first
  const defs = sents.filter(s => isDefinitionSentence(s));
  const candidatesOrdered = Array.from(new Set([...defs, ...sents])); // defs first, then others

  const questions = [];
  const used = new Set();

  for(let i=0; i < candidatesOrdered.length && questions.length < maxQ; i++){
    const s = candidatesOrdered[i];
    // if sentence is still flagged as bad, skip
    if(looksLikeListOrCaption(s)) continue;

    // try MCQ
    const mcq = makeMCQ(s, docPool);
    if(mcq && !used.has(mcq.question)){
      questions.push(mcq); used.add(mcq.question); continue;
    }
    // try cloze
    const cl = makeCloze(s);
    if(cl && !used.has(cl.question)){
      questions.push(cl); used.add(cl.question); continue;
    }
    // try TF (true only)
    const tfp = makeTrueFalsePair(s);
    if(tfp && tfp[0] && !used.has(tfp[0].question)){
      questions.push(tfp[0]); used.add(tfp[0].question); continue;
    }
  }

  // if still not enough, add some falses from top sentences (careful)
  let j = 0;
  while(questions.length < maxQ && j < Math.min(8, candidatesOrdered.length)){
    const pair = makeTrueFalsePair(candidatesOrdered[j]);
    if(pair && pair[1] && !used.has(pair[1].question)){ questions.push(pair[1]); used.add(pair[1].question); }
    j++;
  }

  if(questions.length === 0) throw new Error('Could not generate questions from the document.');

  console.log(`[quizgen] generated ${questions.length} questions`);
  return { meta:{ source_file: pdfPath, generated_at: new Date().toISOString(), question_count: questions.length }, questions };
}

module.exports = { generateQuiz };
