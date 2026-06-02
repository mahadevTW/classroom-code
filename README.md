# Classroom Sync

Real-time code sync between instructor and students over local WiFi.  
No internet needed. No cost. Works with 50+ students.

---

## How It Works

```
Student saves file
  → streams live to instructor's VS Code via WiFi
  → instructor edits & saves
  → fix pushed back to student instantly
```

---

## Repository Structure

```
classroom-sync/
├── server/                  ← Instructor runs this on their laptop
├── instructor-extension/    ← Instructor installs this in VS Code
└── student-extension/       ← Students install this in VS Code
```

---

## Setup

### For the Instructor

**Step 1 — Start the server**
```bash
cd server
npm install
npm start
```

Your IP and URL will be printed:
```
Dashboard : http://192.168.1.40:3000/dashboard
Students connect to: ws://192.168.1.40:3000
```

**Step 2 — Install the instructor extension**
```bash
cd instructor-extension
npm install
npm install -g @vscode/vsce
vsce package
code --install-extension classroom-sync-instructor-1.0.0.vsix
```

Restart VS Code, then:  
`Cmd+Shift+P` → **Classroom Sync: Connect as Instructor** → enter `ws://192.168.1.40:3000`

You'll see a **Classroom Students** panel in the Explorer sidebar.  
Students appear as folders. Click any file to open it. Edit and save to push fix.

---

### For Students

**Step 1 — Download the student extension**

Go to the GitHub repo, download `student-extension/` folder, then:

```bash
cd student-extension
npm install
npm install -g @vscode/vsce
vsce package
code --install-extension classroom-sync-student-1.0.0.vsix
```

**Step 2 — Connect**

Open your project folder in VS Code, then:  
`Ctrl+Shift+P` → **Classroom Sync: Connect to Instructor**
- Enter your name
- Enter the URL your instructor gives you (e.g. `ws://192.168.1.40:3000`)

Status bar bottom-right will show `✓ Class: Your Name` when connected.

---

## What Happens After Connecting

| Action | Result |
|---|---|
| Student types/saves | Instructor sees code update live |
| Instructor edits student file + saves | Fix pushed to student instantly |
| Student gets fix | VS Code asks "Apply Fix?" → one click |
| Instructor right-clicks student → Message | Notification pops up in student's VS Code |
| Instructor broadcasts | All students get a notification |

---

## Requirements

- Node.js installed on instructor's machine
- All devices on the same WiFi network
- VS Code on all machines
