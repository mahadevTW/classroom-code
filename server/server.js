const WebSocket = require('ws');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = 3000;

// Get local IP for display
function getLocalIP() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) return net.address;
    }
  }
  return 'localhost';
}

const server = http.createServer((req, res) => {
  if (req.url === '/' || req.url === '/dashboard') {
    const html = fs.readFileSync(path.join(__dirname, '../dashboard/index.html'), 'utf8');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  } else {
    res.writeHead(404); res.end('Not found');
  }
});

const wss = new WebSocket.Server({ server });

// students: Map<name, { ws, files: Map<path, {content,language,timestamp}>, lastSeen }>
const students = new Map();
const instructors = new Set();

wss.on('connection', (ws) => {
  let role = null;
  let studentName = null;

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    switch (msg.type) {
      case 'join': {
        role = 'student';
        studentName = msg.studentName;
        students.set(studentName, { ws, files: {}, lastSeen: Date.now() });
        console.log(`[+] ${studentName} joined  (${students.size} online)`);
        broadcastToInstructors({ type: 'studentJoined', studentName, count: students.size });
        break;
      }

      case 'joinInstructor': {
        role = 'instructor';
        instructors.add(ws);
        console.log(`[i] Instructor connected`);
        // Send full snapshot of current student states
        const snapshot = {};
        students.forEach((data, name) => {
          snapshot[name] = { files: data.files, lastSeen: data.lastSeen };
        });
        ws.send(JSON.stringify({ type: 'snapshot', students: snapshot }));
        break;
      }

      case 'fileUpdate': {
        const student = students.get(msg.studentName);
        if (student) {
          student.files[msg.filePath] = {
            content: msg.content,
            language: msg.language,
            timestamp: msg.timestamp
          };
          student.lastSeen = Date.now();
        }
        broadcastToInstructors({ type: 'fileUpdate', ...msg });
        break;
      }

      case 'pushFix': {
        // Instructor → specific student
        const target = students.get(msg.targetStudent);
        if (target && target.ws.readyState === WebSocket.OPEN) {
          target.ws.send(JSON.stringify({
            type: 'fix',
            filePath: msg.filePath,
            content: msg.content
          }));
          console.log(`[fix] ${msg.targetStudent} ← ${msg.filePath}`);
        } else {
          ws.send(JSON.stringify({ type: 'error', text: `${msg.targetStudent} is not connected` }));
        }
        break;
      }

      case 'sendMessage': {
        const target = students.get(msg.targetStudent);
        if (target && target.ws.readyState === WebSocket.OPEN) {
          target.ws.send(JSON.stringify({ type: 'message', text: msg.text }));
        }
        break;
      }

      case 'broadcast': {
        students.forEach(data => {
          if (data.ws.readyState === WebSocket.OPEN) {
            data.ws.send(JSON.stringify({ type: 'message', text: msg.text }));
          }
        });
        console.log(`[broadcast] "${msg.text}"`);
        break;
      }
    }
  });

  ws.on('close', () => {
    if (role === 'student' && studentName) {
      students.delete(studentName);
      console.log(`[-] ${studentName} left  (${students.size} online)`);
      broadcastToInstructors({ type: 'studentLeft', studentName, count: students.size });
    } else if (role === 'instructor') {
      instructors.delete(ws);
    }
  });

  ws.on('error', () => {});
});

function broadcastToInstructors(msg) {
  const data = JSON.stringify(msg);
  instructors.forEach(ws => { if (ws.readyState === WebSocket.OPEN) ws.send(data); });
}

const localIP = getLocalIP();
server.listen(PORT, () => {
  console.log('\n╔════════════════════════════════════════╗');
  console.log('║      Classroom Sync Server  ✓          ║');
  console.log('╠════════════════════════════════════════╣');
  console.log(`║  Dashboard : http://${localIP}:${PORT}/dashboard`);
  console.log(`║  Students connect to: ws://${localIP}:${PORT}`);
  console.log('║  Share the ws:// URL with your class   ║');
  console.log('╚════════════════════════════════════════╝\n');
});
