# Vulcan Group Unified Operations Portal

Built **module by module** so each piece is crafted, tested, and shipped live on **Hostinger Business** before moving on.

## Module 0 — Foundation, MySQL 8 & CI/CD Pipeline *(current)*

### Local Setup
```bash
cp .env.example .env
npm install
npm run dev
```
- API health check: `http://localhost:4000/api/health`
- Status UI: `http://localhost:5173`

### Connecting Hostinger MySQL 8
1. In **Hostinger hPanel → Databases → Management**, create a MySQL 8 database and user.
2. Fill `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, and `DB_PASSWORD` in `.env` (locally or in Hostinger Node.js app environment variables).
3. Test connectivity:
   ```bash
   npm run db:test
   ```
4. Apply foundational migration (`entities`, `allowed_domains`, `app_settings`):
   ```bash
   npm run db:migrate
   ```

### GitHub & Hostinger Deployment Pipeline
1. Create a private GitHub repository and push `main`:
   ```bash
   git remote add origin https://github.com/<your-org>/<your-repo>.git
   git push -u origin main
   ```
2. Every push to `main` runs `.github/workflows/ci.yml` (`npm ci` → `npm run typecheck` → `npm run build`).
3. In **Hostinger hPanel → Websites → Node.js Web App**:
   - Connect your GitHub repository (`main` branch).
   - **Node version:** `22`
   - **Build command:** `npm run build`
   - **Start command:** `npm start`
   - Add env vars (`NODE_ENV=production`, `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `APP_URL`).
4. After first deploy, visit `https://<your-domain>/api/health` to confirm `database.status === "connected"`.

## Build Sequence
- **Module 00:** Foundation, MySQL 8 migrations, GitHub Actions CI & Hostinger live deploy *(active)*
- **Module 01:** Vulcan brand design system, mobile PWA shell, Google OAuth & Admin user/role setup
- **Module 02:** 3-Quote Procurement & Finance Memo pipeline (with branded PDF & Shared Drive)
- **Module 03:** Leave Management (unified balance, overlaps, 2-step approval & Calendar sync)
- **Module 04:** Projects, Quick Tasks & 7:30 AM GMT Morning Action Digest
- **Module 05:** Company Hub & Learning Center (Shared Drive SOPs & Read-Acknowledge)
