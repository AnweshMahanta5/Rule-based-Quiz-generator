// renderer.js
const selectBtn = document.getElementById('selectBtn');
const fileInput = document.getElementById('file'); // optional file input
const generateBtn = document.getElementById('generateBtn');
const selectedFileSpan = document.getElementById('selectedFile');
const outputDiv = document.getElementById('output');
const statusDiv = document.getElementById('status');

let selectedPath = null;
let selectedFileObj = null; // File object if used

selectBtn?.addEventListener('click', async () => {
  statusDiv.textContent = '';
  outputDiv.innerHTML = '';
  const p = await window.electronAPI.openFile();
  if (!p) {
    selectedPath = null;
    selectedFileSpan.textContent = 'No file selected';
    return;
  }
  selectedPath = p;
  selectedFileObj = null;
  selectedFileSpan.textContent = p.split(/[\\/]/).pop();
});

// If you have a file input (optional) let user choose directly in UI
if (fileInput) {
  fileInput.addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) {
      selectedFileSpan.textContent = 'No file selected';
      selectedFileObj = null;
      selectedPath = null;
      return;
    }
    selectedFileObj = f;
    // show filename
    selectedFileSpan.textContent = f.name;
    // try to set path if available
    if (f.path) selectedPath = f.path;
  });
}

generateBtn.addEventListener('click', async () => {
  outputDiv.innerHTML = '';
  statusDiv.textContent = '⏳ Generating quiz...';

  try {
    // preferred: if we have an absolute path
    if (selectedPath) {
      const res = await window.electronAPI.generateQuiz(selectedPath);
      if (!res.ok) {
        statusDiv.textContent = '❌ Error: ' + res.error;
        console.error('Backend error:', res.error);
        return;
      }
      renderQuiz(res.data);
      return;
    }

    // else try to send bytes from file input (selectedFileObj)
    if (selectedFileObj) {
      // read as arrayBuffer
      const arrBuf = await selectedFileObj.arrayBuffer();
      const res = await window.electronAPI.generateQuizFromBuffer(selectedFileObj.name, arrBuf);
      if (!res.ok) {
        statusDiv.textContent = '❌ Error: ' + res.error;
        console.error('Backend error:', res.error);
        return;
      }
      renderQuiz(res.data);
      return;
    }

    statusDiv.textContent = '⚠️ No file selected. Use "Select PDF" or choose a file in the input.';
  } catch (err) {
    statusDiv.textContent = '❌ Unexpected error: see console';
    console.error('invoke error', err);
  }
});

function renderQuiz(quiz) {
  if (!quiz || !quiz.questions) {
    statusDiv.textContent = '❌ No quiz generated.';
    return;
  }
  statusDiv.textContent = `✅ Generated ${quiz.questions.length} questions.`;
  outputDiv.innerHTML = quiz.questions.map((q,i) => {
    if (q.type === 'mcq') {
      const opts = q.options ? `<ul>${q.options.map(o=>`<li>${o}</li>`).join('')}</ul>` : '';
      return `<div class="quiz-item"><b>Q${i+1}:</b> ${q.question}<br>${opts}<i>Answer:</i> ${q.answer_text||q.answer||q.answer_index}</div>`;
    } else if (q.type === 'fill_blank') {
      return `<div class="quiz-item"><b>Q${i+1}:</b> ${q.question}<br><i>Answer:</i> ${q.answer_text}</div>`;
    } else if (q.type === 'true_false') {
      return `<div class="quiz-item"><b>Q${i+1}:</b> ${q.question}<br><i>Answer:</i> ${q.answer}</div>`;
    } else {
      return `<div class="quiz-item"><b>Q${i+1}:</b> ${JSON.stringify(q)}</div>`;
    }
  }).join('');
}
