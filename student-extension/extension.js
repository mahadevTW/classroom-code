const vscode = require('vscode');
const WebSocket = require('ws');

let ws = null;
let statusBar = null;
let reconnectTimer = null;
let changeTimer = null;
let serverUrl = null;

function activate(context) {
  statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusBar.text = '$(plug) Class: Disconnected';
  statusBar.command = 'classroomSync.connect';
  statusBar.show();
  context.subscriptions.push(statusBar);

  context.subscriptions.push(
    vscode.commands.registerCommand('classroomSync.connect', promptAndConnect),
    vscode.commands.registerCommand('classroomSync.disconnect', disconnect)
  );

  context.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument(doc => sendFile(doc))
  );

  context.subscriptions.push(
    vscode.workspace.onDidChangeTextDocument(e => {
      clearTimeout(changeTimer);
      changeTimer = setTimeout(() => sendFile(e.document), 800);
    })
  );

  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor(editor => {
      if (editor) sendFile(editor.document);
    })
  );
}

async function promptAndConnect() {
  const config = vscode.workspace.getConfiguration('classroomSync');
  let name = config.get('studentName');

  if (!name) {
    name = await vscode.window.showInputBox({
      prompt: 'Enter your name (shown to instructor)',
      placeHolder: 'e.g. Vasudev Surwase'
    });
    if (!name) return;
    await config.update('studentName', name, vscode.ConfigurationTarget.Global);
  }

  const url = await vscode.window.showInputBox({
    prompt: 'Enter instructor server URL (ask your instructor)',
    placeHolder: 'ws://192.168.1.40:3000',
    value: config.get('serverUrl') || 'ws://192.168.1.40:3000'
  });
  if (!url) return;

  await config.update('serverUrl', url, vscode.ConfigurationTarget.Global);
  serverUrl = url;
  connectWebSocket();
}

function connectWebSocket() {
  if (ws) ws.terminate();
  const config = vscode.workspace.getConfiguration('classroomSync');
  const url = serverUrl || config.get('serverUrl');
  const name = config.get('studentName');

  statusBar.text = '$(sync~spin) Class: Connecting...';

  ws = new WebSocket(url);

  ws.on('open', () => {
    statusBar.text = `$(check) Class: ${name}`;
    vscode.window.showInformationMessage(`✅ Connected! Instructor can see your code.`);
    send({ type: 'join', studentName: name });
    const editor = vscode.window.activeTextEditor;
    if (editor) sendFile(editor.document);
  });

  ws.on('message', data => {
    try { handleMessage(JSON.parse(data)); } catch {}
  });

  ws.on('close', () => {
    statusBar.text = '$(plug) Class: Disconnected';
    reconnectTimer = setTimeout(connectWebSocket, 5000);
  });

  ws.on('error', err => {
    statusBar.text = '$(error) Class: Error';
    vscode.window.showErrorMessage(`Cannot connect: ${err.message}`);
  });
}

function disconnect() {
  clearTimeout(reconnectTimer);
  if (ws) { ws.close(); ws = null; }
  statusBar.text = '$(plug) Class: Disconnected';
}

function sendFile(document) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  if (document.uri.scheme !== 'file') return;

  const config = vscode.workspace.getConfiguration('classroomSync');
  const folders = vscode.workspace.workspaceFolders;
  let filePath = document.fileName;
  if (folders && folders.length > 0) {
    filePath = document.fileName.replace(folders[0].uri.fsPath, '') || document.fileName;
  }

  send({
    type: 'fileUpdate',
    studentName: config.get('studentName'),
    filePath: filePath.replace(/\\/g, '/'),
    language: document.languageId,
    content: document.getText(),
    timestamp: Date.now()
  });
}

function send(data) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data));
}

async function handleMessage(msg) {
  if (msg.type === 'fix') {
    const choice = await vscode.window.showInformationMessage(
      `📩 Instructor fixed ${msg.filePath} — apply changes?`,
      'Apply Fix', 'Ignore'
    );
    if (choice !== 'Apply Fix') return;

    const folders = vscode.workspace.workspaceFolders;
    if (!folders) return;

    const uri = vscode.Uri.file(folders[0].uri.fsPath + msg.filePath);
    await vscode.workspace.fs.writeFile(uri, Buffer.from(msg.content, 'utf8'));
    const doc = await vscode.workspace.openTextDocument(uri);
    await vscode.window.showTextDocument(doc);
    vscode.window.showInformationMessage('✅ Fix applied!');
  }

  if (msg.type === 'message') {
    vscode.window.showInformationMessage(`💬 Instructor: ${msg.text}`);
  }
}

function deactivate() { disconnect(); }
module.exports = { activate, deactivate };
