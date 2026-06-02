const vscode = require('vscode');
const WebSocket = require('ws');
const path = require('path');
const os = require('os');
const fs = require('fs');

let ws = null;
let statusBar = null;
let treeProvider = null;
let reconnectTimer = null;

// Root folder where student files are written locally
const ROOT = path.join(os.tmpdir(), 'classroom-sync-instructor');

function activate(context) {
  fs.mkdirSync(ROOT, { recursive: true });

  // Status bar
  statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusBar.text = '$(plug) Classroom: Disconnected';
  statusBar.command = 'classroomInstructor.connect';
  statusBar.show();
  context.subscriptions.push(statusBar);

  // Tree view — shows Students/ folder structure
  treeProvider = new StudentTreeProvider(ROOT);
  const treeView = vscode.window.createTreeView('classroomStudents', {
    treeDataProvider: treeProvider,
    showCollapseAll: true
  });
  context.subscriptions.push(treeView);

  // Commands
  context.subscriptions.push(
    vscode.commands.registerCommand('classroomInstructor.connect', connect),
    vscode.commands.registerCommand('classroomInstructor.disconnect', disconnect),
    vscode.commands.registerCommand('classroomInstructor.openFile', openStudentFile),
    vscode.commands.registerCommand('classroomInstructor.pushFix', pushFix),
    vscode.commands.registerCommand('classroomInstructor.messageStudent', messageStudent),
    vscode.commands.registerCommand('classroomInstructor.broadcast', broadcast),
    vscode.commands.registerCommand('classroomInstructor.refresh', () => treeProvider.refresh())
  );

  // When instructor saves a student file → push fix automatically
  context.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument(doc => {
      if (doc.uri.fsPath.startsWith(ROOT)) {
        autoPushFix(doc);
      }
    })
  );
}

// ── WEBSOCKET ────────────────────────────────────────────────────────────────
async function connect() {
  const serverUrl = await vscode.window.showInputBox({
    prompt: 'Enter Classroom Sync server URL',
    placeHolder: 'ws://192.168.1.40:3000',
    value: 'ws://192.168.1.40:3000'
  });
  if (!serverUrl) return;
  connectWebSocket(serverUrl);
}

function connectWebSocket(url) {
  if (ws) ws.terminate();
  statusBar.text = '$(sync~spin) Classroom: Connecting...';

  ws = new WebSocket(url);

  ws.on('open', () => {
    statusBar.text = '$(eye) Classroom: Instructor';
    vscode.window.showInformationMessage('✅ Connected as instructor!');
    ws.send(JSON.stringify({ type: 'joinInstructor' }));
    clearTimeout(reconnectTimer);
  });

  ws.on('message', data => {
    try { handleMessage(JSON.parse(data), url); } catch {}
  });

  ws.on('close', () => {
    statusBar.text = '$(plug) Classroom: Disconnected';
    reconnectTimer = setTimeout(() => connectWebSocket(url), 5000);
  });

  ws.on('error', err => {
    statusBar.text = '$(error) Classroom: Error';
    vscode.window.showErrorMessage(`Connection error: ${err.message}`);
  });
}

function disconnect() {
  clearTimeout(reconnectTimer);
  if (ws) { ws.close(); ws = null; }
  statusBar.text = '$(plug) Classroom: Disconnected';
}

// ── HANDLE INCOMING MESSAGES ─────────────────────────────────────────────────
function handleMessage(msg, serverUrl) {
  if (msg.type === 'snapshot') {
    // Restore all current student files
    Object.entries(msg.students).forEach(([name, data]) => {
      Object.entries(data.files || {}).forEach(([filePath, fileData]) => {
        writeStudentFile(name, filePath, fileData.content);
      });
    });
    treeProvider.refresh();
  }

  if (msg.type === 'studentJoined') {
    vscode.window.showInformationMessage(`🟢 ${msg.studentName} joined`);
    treeProvider.refresh();
    statusBar.text = `$(eye) Classroom: ${msg.count} students`;
  }

  if (msg.type === 'studentLeft') {
    vscode.window.showInformationMessage(`🔴 ${msg.studentName} left`);
    treeProvider.refresh();
    statusBar.text = `$(eye) Classroom: ${msg.count} students`;
  }

  if (msg.type === 'fileUpdate') {
    const localPath = writeStudentFile(msg.studentName, msg.filePath, msg.content);
    treeProvider.refresh();

    // If this file is currently open in editor, update it silently
    const openDoc = vscode.workspace.textDocuments.find(d => d.uri.fsPath === localPath);
    if (openDoc) {
      const edit = new vscode.WorkspaceEdit();
      const full = new vscode.Range(
        openDoc.positionAt(0),
        openDoc.positionAt(openDoc.getText().length)
      );
      edit.replace(openDoc.uri, full, msg.content);
      vscode.workspace.applyEdit(edit);
    }
  }
}

// ── FILE HELPERS ─────────────────────────────────────────────────────────────
function writeStudentFile(studentName, filePath, content) {
  // Normalize path separators
  const normalized = filePath.replace(/\\/g, '/').replace(/^\//, '');
  const localPath = path.join(ROOT, sanitizeName(studentName), normalized);
  fs.mkdirSync(path.dirname(localPath), { recursive: true });
  fs.writeFileSync(localPath, content, 'utf8');
  return localPath;
}

function sanitizeName(name) {
  return name.replace(/[^a-zA-Z0-9 _-]/g, '_');
}

function getStudentAndFileFromPath(fsPath) {
  const rel = path.relative(ROOT, fsPath);
  const parts = rel.split(path.sep);
  const studentName = parts[0];
  const filePath = '/' + parts.slice(1).join('/');
  return { studentName, filePath };
}

// ── COMMANDS ─────────────────────────────────────────────────────────────────
async function openStudentFile(item) {
  const uri = vscode.Uri.file(item.resourceUri.fsPath);
  await vscode.window.showTextDocument(uri, { preview: false });
}

async function pushFix(item) {
  // Can be called from tree item right-click OR from saved file
  let fsPath = item?.resourceUri?.fsPath;
  if (!fsPath) {
    fsPath = vscode.window.activeTextEditor?.document.uri.fsPath;
  }
  if (!fsPath || !fsPath.startsWith(ROOT)) {
    vscode.window.showErrorMessage('Open a student file first.');
    return;
  }

  const content = fs.readFileSync(fsPath, 'utf8');
  const { studentName, filePath } = getStudentAndFileFromPath(fsPath);

  send({ type: 'pushFix', targetStudent: studentName, filePath, content });
  vscode.window.showInformationMessage(`⚡ Fix pushed to ${studentName}`);
}

async function autoPushFix(doc) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  const { studentName, filePath } = getStudentAndFileFromPath(doc.uri.fsPath);
  send({ type: 'pushFix', targetStudent: studentName, filePath, content: doc.getText() });
  vscode.window.setStatusBarMessage(`⚡ Fix pushed to ${studentName}`, 3000);
}

async function messageStudent(item) {
  const studentName = item?.label || item?.studentName;
  if (!studentName) return;
  const text = await vscode.window.showInputBox({ prompt: `Message to ${studentName}` });
  if (text) send({ type: 'sendMessage', targetStudent: studentName, text });
}

async function broadcast() {
  const text = await vscode.window.showInputBox({ prompt: 'Broadcast message to all students' });
  if (text) {
    send({ type: 'broadcast', text });
    vscode.window.showInformationMessage(`📢 Broadcast sent`);
  }
}

function send(data) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data));
}

// ── TREE PROVIDER ─────────────────────────────────────────────────────────────
class StudentTreeProvider {
  constructor(root) {
    this.root = root;
    this._onDidChangeTreeData = new vscode.EventEmitter();
    this.onDidChangeTreeData = this._onDidChangeTreeData.event;
  }

  refresh() { this._onDidChangeTreeData.fire(); }

  getTreeItem(element) { return element; }

  getChildren(element) {
    // Folders/files to always ignore
    const IGNORE = new Set(['node_modules', '.git', '.vscode', '__pycache__', '.DS_Store']);

    if (!element) {
      // Root: list student folders
      if (!fs.existsSync(this.root)) return [];
      return fs.readdirSync(this.root)
        .filter(name => {
          if (IGNORE.has(name) || name.startsWith('.')) return false;
          return fs.statSync(path.join(this.root, name)).isDirectory();
        })
        .map(name => {
          const item = new vscode.TreeItem(name, vscode.TreeItemCollapsibleState.Expanded);
          item.iconPath = new vscode.ThemeIcon('person');
          item.contextValue = 'student';
          item.studentName = name;
          item.label = name;
          return item;
        });
    }

    // Student folder: show file tree
    const studentPath = element.studentName
      ? path.join(this.root, element.studentName, element.subPath || '')
      : element.resourceUri.fsPath;

    if (!fs.existsSync(studentPath)) return [];

    return fs.readdirSync(studentPath)
      .filter(name => !IGNORE.has(name) && !name.startsWith('.'))
      .map(name => {
        const fullPath = path.join(studentPath, name);
        const stat = fs.statSync(fullPath);
        if (stat.isDirectory()) {
          const item = new vscode.TreeItem(name, vscode.TreeItemCollapsibleState.Expanded);
          item.iconPath = vscode.ThemeIcon.Folder;
          item.resourceUri = vscode.Uri.file(fullPath);
          item.studentName = element.studentName || element.label;
          item.subPath = path.join(element.subPath || '', name);
          item.contextValue = 'folder';
          return item;
        } else {
          const item = new vscode.TreeItem(name, vscode.TreeItemCollapsibleState.None);
          item.resourceUri = vscode.Uri.file(fullPath);
          item.command = {
            command: 'classroomInstructor.openFile',
            title: 'Open File',
            arguments: [item]
          };
          item.contextValue = 'studentFile';
          item.iconPath = vscode.ThemeIcon.File;
          return item;
        }
      });
  }
}

function deactivate() { disconnect(); }
module.exports = { activate, deactivate };
