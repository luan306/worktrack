const multer = require('multer');
const path   = require('path');
const fs     = require('fs');

const uploadDir = path.join(__dirname, '../uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

// Đuôi file chạy được trong trình duyệt / hệ điều hành
const BLOCKED_EXT = new Set([
  '.html', '.htm', '.xhtml', '.shtml', '.svg', '.svgz', '.xml', '.xsl', '.js', '.mjs', '.jsp', '.php',
  '.exe', '.msi', '.bat', '.cmd', '.com', '.scr', '.ps1', '.vbs', '.vbe', '.wsf', '.hta', '.jar', '.sh', '.dll', '.lnk',
]);
const safeExt = (name) => path.extname(name).toLowerCase().replace(/[^a-z0-9.]/g, '').slice(0, 10);

// Multer đọc tên file là latin1 → tiếng Việt bị vỡ ("YÃªu cáº§u..."). Giải mã lại thành UTF-8.
const fixName = (name) => {
  if (!name || !/[\u0080-ÿ]/.test(name) || /[^\u0000-ÿ]/.test(name)) return name;
  const fixed = Buffer.from(name, 'latin1').toString('utf8');
  return fixed.includes('�') ? name : fixed;
};

const storage =multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename:    (req, file, cb) => {
    const name = `${Date.now()}-${Math.random().toString(36).slice(2)}${safeExt(file.originalname)}`;
    cb(null, name);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 20 * 1024 * 1024 }, // 20MB — khớp client_max_body_size của nginx
  fileFilter: (req, file, cb) => {
    file.originalname = fixName(file.originalname);
    if (BLOCKED_EXT.has(safeExt(file.originalname))) {
      return cb(Object.assign(new Error('Loại file này không được phép tải lên'), { status: 400 }));
    }
    cb(null, true);
  },
});

module.exports = upload;