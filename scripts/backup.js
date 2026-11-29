// Sauvegarde à chaud de la base SQLite (VACUUM INTO) avec rotation : garde les 14 dernières.
// Usage : npm run backup  (à planifier chaque nuit, ex. cron « 0 3 * * * »)
const fs = require('fs');
const path = require('path');
const { db } = require('../db');
const dir = process.env.BACKUP_DIR || path.join(__dirname, '..', 'backups');
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, `batimatch-${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite`);
db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
const all = fs.readdirSync(dir).filter(f => f.startsWith('batimatch-')).sort();
all.slice(0, Math.max(0, all.length - 14)).forEach(f => fs.unlinkSync(path.join(dir, f)));
console.log(`Sauvegarde : ${file}`);
