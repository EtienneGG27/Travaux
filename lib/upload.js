const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const root = process.env.UPLOAD_DIR || path.join(__dirname, '..', 'uploads');
['photos', 'private'].forEach(d => fs.mkdirSync(path.join(root, d), { recursive: true }));
const IMG = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
const DOC = { ...IMG, 'application/pdf': '.pdf' };
function make(dir, types, max) {
  return multer({
    storage: multer.diskStorage({
      destination: path.join(root, dir),
      filename: (req, file, cb) => cb(null, crypto.randomBytes(12).toString('hex') + types[file.mimetype]),
    }),
    limits: { fileSize: 5 * 1024 * 1024, files: max },
    fileFilter: (req, file, cb) => cb(null, !!types[file.mimetype]),
  });
}
module.exports = { photos: make('photos', IMG, 5), portfolio: make('photos', IMG, 9), layoutImg: make('photos', IMG, 1), privateDoc: make('private', DOC, 1), root };
