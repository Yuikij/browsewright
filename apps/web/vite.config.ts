import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"

const target = process.env.VITE_DEV_API_TARGET ?? "http://127.0.0.1:8787"

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: "0.0.0.0",
    port: 5173,
    proxy: {
      "/api": {
        target,
        changeOrigin: true,
        ws: true,
      },
      "/artifacts": {
        target,
        changeOrigin: true,
      },
      "/mcp": {
        target,
        changeOrigin: true,
      },
      "/.well-known": {
        target,
        changeOrigin: true,
      },
      "/oauth": {
        target,
        changeOrigin: true,
      },
    },
  },
})
