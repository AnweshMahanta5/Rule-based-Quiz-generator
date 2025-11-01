const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { generateQuiz } = require('./backend/quizGenerator');

function createWindow() {
  const win = new BrowserWindow({
    width: 420,
    height: 800,
    title: "Offline Quiz Generator",
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  // win.webContents.openDevTools();
  win.loadFile('index.html');
}

ipcMain.handle('open-file', async () => {
  const res = await dialog.showOpenDialog({
    properties: ['openFile'],
    filters: [{ name: 'PDF Files', extensions: ['pdf'] }]
  });
  if (res.canceled || !res.filePaths || res.filePaths.length === 0) return null;
  return res.filePaths[0];
});

ipcMain.handle('generate-quiz', async (event, filePath) => {
  try {
    if (!filePath) throw new Error('No file path provided to generate-quiz');
    const result = await generateQuiz(filePath);
    return { ok: true, data: result };
  } catch (err) {
    console.error('generate-quiz error:', err);
    return { ok: false, error: String(err) };
  }
});

// NEW: receive raw bytes from renderer, write to temp file and call generateQuiz
ipcMain.handle('generate-quiz-buffer', async (event, fileName, arrayBuffer) => {
  try {
    if (!arrayBuffer) throw new Error('No buffer received');
    // Ensure filename ends with .pdf
    const safeName = (fileName && fileName.toString()) ? path.basename(fileName.toString()) : `upload-${Date.now()}.pdf`;
    const tmpPath = path.join(os.tmpdir(), `oqg-${Date.now()}-${safeName}`);
    // arrayBuffer may be a Transferable; convert to Buffer
    const buffer = Buffer.from(arrayBuffer);
    fs.writeFileSync(tmpPath, buffer);
    const result = await generateQuiz(tmpPath);
    // clean up temp file (ignore errors)
    try { fs.unlinkSync(tmpPath); } catch(e){ /* ignore */ }
    return { ok: true, data: result };
  } catch (err) {
    console.error('generate-quiz-buffer error:', err);
    return { ok: false, error: String(err) };
  }
});

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
