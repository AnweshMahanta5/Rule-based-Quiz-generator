// preload.js
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  openFile: () => ipcRenderer.invoke('open-file'),
  generateQuiz: (filePath) => ipcRenderer.invoke('generate-quiz', filePath),
  // new: send file bytes (ArrayBuffer) to main
  generateQuizFromBuffer: (fileName, arrayBuffer) => ipcRenderer.invoke('generate-quiz-buffer', fileName, arrayBuffer)
});
