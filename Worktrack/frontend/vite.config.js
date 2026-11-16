import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Thư viện nền tách ra file riêng: chúng gần như không đổi giữa các lần cập nhật web → tên file (mã băm)
// giữ nguyên → trình duyệt dùng lại bản đã lưu (nginx cache 1 năm). Mỗi lần cập nhật mọi người chỉ phải
// tải lại phần code app (~vài chục KB) thay vì cả ~320KB như trước.
const VENDOR = [
  ['vendor-react', /[\\/]node_modules[\\/](react|react-dom|scheduler|react-router|react-router-dom|zustand|use-sync-external-store)[\\/]/],
  ['vendor-net', /[\\/]node_modules[\\/](axios|socket\.io-client|socket\.io-parser|engine\.io-client|engine\.io-parser|@socket\.io|i18next|react-i18next|html-parse-stringify|void-elements)[\\/]/],
]

// Mã phiên bản của MỖI lần build: nhúng vào code (__APP_BUILD__) + ghi ra dist/version.json.
// Tab đang mở so 2 mã này để biết vừa có bản mới (src/lib/appVersion.js) → mời / tự tải lại đúng lúc.
const BUILD_ID = new Date().toISOString().replace(/\D/g, '').slice(0, 14)
const versionFile = () => ({
  name: 'wt-version-file',
  apply: 'build',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build: BUILD_ID }) })
  },
})

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), versionFile()],
  define: { __APP_BUILD__: JSON.stringify(BUILD_ID) },
  server: {
    // Bind ra 0.0.0.0 để các máy khác trong mạng LAN (điện thoại, laptop khác) truy cập được
    // qua IP LAN của máy, không chỉ localhost
    host: true,
    port: 5173,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          for (const [name, re] of VENDOR) if (re.test(id)) return name
        },
      },
    },
  },
})
