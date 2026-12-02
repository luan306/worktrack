process.env.TZ = process.env.APP_TZ || 'Asia/Ho_Chi_Minh'; // giờ VN kể cả khi container chạy UTC — đặt TRƯỚC mọi new Date()
require('dotenv').config();
const express      = require('express');
const http         = require('http');
const cors         = require('cors');
const path         = require('path');
const compression  = require('compression');
const helmet       = require('helmet');
const rateLimit    = require('express-rate-limit');
const jwt          = require('jsonwebtoken');
const JWT_KEY      = require('./utils/jwtKey');

const { setupRealtime } = require('./realtime');

const app = express();

// ── Tắt êm khi cập nhật (xem gracefulShutdown cuối file) ──
// Ghi nhớ các response chưa gửi xong: lúc bắt đầu tắt, đánh dấu để chúng gửi kèm "Connection: close"
// → kết nối tự đóng gọn ngay sau khi trả lời, không bị cắt ngang giữa chừng.
let shuttingDown = false;
const openResponses = new Set();
app.use((req, res, next) => {
  if (shuttingDown) res.shouldKeepAlive = false;
  else { openResponses.add(res); res.on('close', () => openResponses.delete(res)); }
  next();
});

// Khi chạy sau nginx (Docker): tin 1 lớp proxy để rate-limit thấy IP thật của người dùng thay vì IP của nginx
if (process.env.TRUST_PROXY) app.set('trust proxy', +process.env.TRUST_PROXY || process.env.TRUST_PROXY);

// ── Bảo mật HTTP headers ──
app.use(helmet({
  contentSecurityPolicy: false, // tắt CSP để không block frontend assets
  crossOriginEmbedderPolicy: false,
}));

// ── CORS ──
app.use(cors({
  origin: '*',
  methods: ['GET','POST','PUT','DELETE','PATCH','OPTIONS'],
  allowedHeaders: ['Content-Type','Authorization'],
}));
app.options('*', cors());

// ── Gzip ──
app.use(compression());

// Body parser
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true, limit: '5mb' }));

// Rate limit chung cho API
const apiLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 phút
  max: 600,                  // 600 request/phút/IP — trang Board 1 lần tải đã ~5 + số nhóm request
  message: { success: false, message: 'Quá nhiều request. Thử lại sau.' },
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.path.startsWith('/uploads'), // skip static files
  // Đếm theo TÀI KHOẢN khi đã đăng nhập (token hợp lệ), chưa đăng nhập thì theo IP.
  // Trước đây chỉ theo IP → cả văn phòng ra Internet qua 1 IP (NAT / VPN / proxy) dùng chung 600 lượt/phút
  // → đông người là bị 429 hàng loạt. Chỉ kiểm chữ ký (không đọc DB) nên gần như không tốn gì.
  keyGenerator: (req) => {
    const h = req.headers.authorization;
    if (h && h.startsWith('Bearer ')) {
      try { const id = jwt.verify(h.slice(7), JWT_KEY, { algorithms: ['HS256'] }).id; if (id) return 'u:' + id; } catch { /* token hỏng/hết hạn → theo IP */ }
    }
    return 'ip:' + rateLimit.ipKeyGenerator(req.ip || '');
  },
});

app.use('/api', apiLimiter);

// Static uploads — thử cả 2 đường dẫn
app.use('/uploads', (req, res, next) =>
  /^worktrack_period_/i.test(path.basename(req.path)) ? res.status(404).end() : next());
// Ảnh/PDF được xem trực tiếp; mọi loại khác buộc tải về
const INLINE_OK = /\.(png|jpe?g|gif|webp|bmp|pdf)$/i;
const uploadPaths = [
  path.join(__dirname, 'uploads'),
  path.join(__dirname, '../uploads'),
];
uploadPaths.forEach(p => {
  const fs = require('fs');
  if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
  app.use('/uploads', express.static(p, {
    maxAge: '1d',
    setHeaders: (res, filePath) => {
      if (!INLINE_OK.test(filePath)) res.setHeader('Content-Disposition', 'attachment');
      // helmet mặc định "same-origin" → trang chạy ở cổng/domain khác (dev :5173, hoặc mở qua IP) không hiện được ảnh
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    },
  }));
});

// ── Serve React frontend ──
const frontendDist = path.join(__dirname, '../../frontend/dist');
const fs = require('fs');
if (fs.existsSync(frontendDist)) {
  // Giống nginx (frontend/nginx.conf): file trong /assets có mã băm → giữ lâu; index.html + version.json
  // KHÔNG được cache, nếu không sau khi cập nhật trình duyệt vẫn mở bản cũ (đi tìm file JS đã bị xóa)
  app.use(express.static(frontendDist, {
    setHeaders: (res, filePath) => {
      if (/[\\/]assets[\\/]/.test(filePath)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      else res.setHeader('Cache-Control', 'no-cache');
    },
  }));
}

// ── Production: không trả chi tiết lỗi nội bộ (câu SQL, tên bảng...) cho client ──
if (process.env.NODE_ENV === 'production') {
  app.use((req, res, next) => {
    const json = res.json.bind(res);
    res.json = (body) => {
      if (res.statusCode >= 500 && body && typeof body === 'object') {
        console.error('[500]', req.method, req.originalUrl, body.message || body.error);
        body = { success: false, message: 'Lỗi máy chủ, vui lòng thử lại' };
      }
      return json(body);
    };
    next();
  });
}

// ── Health (Docker healthcheck) — đặt TRƯỚC SPA fallback, nếu không /health trả về index.html ──
app.get('/health', (_, res) => res.json({ ok: true, time: new Date() }));

// ── Routes ──
app.use('/api', require('./routes/index'));

// ── SPA fallback ──
if (fs.existsSync(frontendDist)) {
  app.get(/^(?!\/api).*/, (_, res) => {
    res.set('Cache-Control', 'no-cache').sendFile(path.join(frontendDist, 'index.html'));
  });
}

// ── 404 ──
app.use((_, res) => res.status(404).json({ success: false, message: 'Not found' }));

// ── Error handler ──
app.use((err, _, res, __) => {
  // Lỗi do request sai (file quá lớn / bị chặn, JSON hỏng...) → 400 kèm lý do
  const status = err.status || err.statusCode || (err.name === 'MulterError' ? 400 : 500);
  if (status >= 500) console.error(err.stack);
  const message = err.code === 'LIMIT_FILE_SIZE' ? 'File vượt quá 20MB'
    : status < 500 ? err.message : 'Server error';
  res.status(status).json({ success: false, message });
});

// HTTP + Socket.IO
const server = http.createServer(app);
// nginx giữ kết nối tới backend để dùng lại (keepalive 60s, frontend/nginx.conf) → backend phải giữ LÂU HƠN,
// nếu không Node (mặc định 5s) đóng đúng lúc nginx vừa gửi request → thỉnh thoảng lỗi 502
server.keepAliveTimeout = 65 * 1000;
server.headersTimeout = 66 * 1000;
const io = setupRealtime(server); // xác thực socket, online/treo, phòng CV — src/realtime/

// Cho các route/controller lấy io qua req.app.get('io')
app.set('io', io);

// ── Lấy IP LAN để log ra cho tiện test từ điện thoại/Expo ──
function getLocalIp() {
  const os = require('os');
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const iface of ifaces[name]) {
      // Bỏ qua IPv6 và địa chỉ loopback (127.0.0.1)
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return 'localhost'; // fallback nếu không tìm thấy interface nào
}

const PORT = process.env.PORT || 3001;
// ⚠️ NẠP XONG phân quyền / cài đặt / quy trình RỒI MỚI mở cổng nhận request.
// Trước đây mở cổng trước → ngay sau khi cập nhật code, mọi tab nối lại cùng lúc hỏi /auth/me đúng lúc bảng quyền
// chưa nạp → nhận quyền MẶC ĐỊNH (mất quyền Admin cấp riêng: vd nút "Tạo CV") tới khi F5.
// Trong lúc chờ (thường < 1 giây) nginx trả 502 → giao diện tự thử lại + hiện "Hệ thống đang cập nhật".
// MySQL chậm / lỗi → tối đa 15 giây vẫn mở cổng (các bảng quyền tự thử nạp lại mỗi phút).
const STARTUP_TIMEOUT_MS = 15 * 1000;
const startupTasks = [
  require('./config/permissions').init(),      // bảng phân quyền (tự tạo nếu chưa có)
  require('./config/settings').init(),         // cài đặt hệ thống (Admin bật / tắt)
  require('./config/logModes').init(),         // chế độ ghi nhật ký theo từng người (Nhật ký → 🔕 Chế độ ghi)
  require('./services/approvalService').init(),// yêu cầu cần Leader nhóm khác duyệt
  require('./config/access').init(),           // bộ phân quyền theo hành động (Quản trị → 🔐 Phân quyền)
  require('./config/workflow').init(),         // quy trình (Quản trị → 🔀 Quy trình)
].map((p) => Promise.resolve(p).catch((e) => console.error('[startup]', e?.message || e)));
// index cần thiết: chạy nền như trước (có thể lâu trên bảng lớn, không liên quan quyền) → không bắt chờ
require('./config/indexes').ensureIndexes();
const startedAt = Date.now();
Promise.race([Promise.all(startupTasks), new Promise((r) => setTimeout(r, STARTUP_TIMEOUT_MS))]).then(() => {
  server.listen({ port: PORT, backlog: 4096 }, () => {
    const localIp = getLocalIp();
    console.log(`🚀 WorkTrack API → http://localhost:${PORT}  (nạp cấu hình ${Date.now() - startedAt}ms)`);
    console.log(`🌐 LAN            → http://${localIp}:${PORT}`);
    console.log(`🔌 Socket.IO đã sẵn sàng`);
  });
});

// ── Tự động chốt kỳ + xuất Excel + reset điểm (00:00 ngày 01/04 và 01/10) ──
require('./cron/scoreAutoLock.cron');
require('./cron/maintenance.cron');
// ── Nhắc chấm điểm (leader) + nhắc ghi việc (nhân viên) — 08:00 sáng T2–T6 ──
require('./cron/worklogReminder.cron')(io);

// Chống sập
process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection]', reason?.stack || reason);
});
// Lỗi đồng bộ không bắt được thì trạng thái process không còn tin cậy
process.on('uncaughtException', (err) => {
  console.error('[uncaughtException]', err.stack || err);
  process.exit(1);
});

// Tắt êm khi cập nhật (docker compose up -d gửi SIGTERM, chờ tối đa stop_grace_period rồi mới giết):
//   1. mọi response từ giờ kèm "Connection: close" — request đang chạy vẫn được trả lời xong rồi kết nối tự đóng
//   2. sau 1s (cho các request đang trên đường tới kịp vào) mới ngừng nhận kết nối mới + dọn kết nối rảnh.
//      Đóng kết nối rảnh NGAY lập tức sẽ cắt cả request vừa tới mà chưa kịp đọc (ECONNRESET)
//   3. ngắt socket realtime → các tab tự nối lại vào bản mới khi nó lên; đóng MySQL rồi thoát
// ⚠️ Không dùng io.close(): hàm đó đóng luôn HTTP server ngay → cắt ngang request đang xử lý (lỗi cũ).
const SHUTDOWN_TIMEOUT_MS = 10 * 1000;
function gracefulShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n🛑 Nhận ${signal}, đang tắt server (chờ các request đang chạy xong)...`);
  for (const res of openResponses) if (!res.headersSent) res.shouldKeepAlive = false;
  // Báo mọi người đang mở web: "🔄 Hệ thống đang cập nhật" (components/ConnectionBanner.jsx) thay vì "mất kết nối".
  // Ngắt socket SAU một chút để tin báo kịp tới trước khi kết nối đóng.
  io.emit('server:updating', { at: Date.now() });
  setTimeout(() => io.disconnectSockets(true), 300).unref();
  setTimeout(() => {
    server.close(async () => {
      try { await require('./config/db').end(); } catch { /* đã đóng */ }
      console.log('✅ Đã tắt êm');
      process.exit(0);
    });
    // kết nối keepalive vừa rảnh ra (không còn request nào) → đóng dần, không chờ hết hạn 65s
    setInterval(() => server.closeIdleConnections?.(), 250).unref();
  }, 1000).unref();
  setTimeout(() => {
    console.error(`⚠️  Quá ${SHUTDOWN_TIMEOUT_MS / 1000}s vẫn còn request chưa xong → buộc thoát`);
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS).unref();
}

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.once('SIGUSR2', () => {
  // nodemon gửi SIGUSR2 trước khi restart process
  gracefulShutdown('SIGUSR2 (nodemon restart)');
});