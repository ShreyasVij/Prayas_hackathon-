import { execSync } from "child_process";
import fs from "fs";
import path from "path";

const webDir = path.resolve(import.meta.dirname, "..");
const appDir = path.join(webDir, "app");
const backupDir = path.join(webDir, ".cap-export-backup");
const appBackupDir = path.join(backupDir, "app-routes");

fs.mkdirSync(appBackupDir, { recursive: true });

const movedItems = [];

try {
  // 1. Temporarily move middleware.ts
  const middlewareSrc = path.join(webDir, "middleware.ts");
  const middlewareDst = path.join(backupDir, "middleware.ts");
  if (fs.existsSync(middlewareSrc)) {
    fs.renameSync(middlewareSrc, middlewareDst);
    movedItems.push({ src: middlewareSrc, dst: middlewareDst });
  }

  // 1b. Temporarily move root app/page.tsx (uses server cookies/redirect; out/minor.html becomes out/index.html)
  const rootPageSrc = path.join(appDir, "page.tsx");
  const rootPageDst = path.join(backupDir, "page.tsx");
  if (fs.existsSync(rootPageSrc)) {
    fs.renameSync(rootPageSrc, rootPageDst);
    movedItems.push({ src: rootPageSrc, dst: rootPageDst });
  }

  // 2. Temporarily move all app/ subdirectories except "minor" (and keep root files like layout.tsx, globals.css)
  for (const entry of fs.readdirSync(appDir, { withFileTypes: true })) {
    if (entry.isDirectory() && entry.name !== "minor") {
      if (entry.name === "doctor") {
        // AppLayout.tsx imports @/app/doctor/Navbar_doc — keep only Navbar_doc.tsx
        const docDir = path.join(appDir, "doctor");
        const docBackup = path.join(appBackupDir, "doctor");
        fs.mkdirSync(docBackup, { recursive: true });
        for (const docEntry of fs.readdirSync(docDir, { withFileTypes: true })) {
          if (docEntry.name !== "Navbar_doc.tsx") {
            const s = path.join(docDir, docEntry.name);
            const d = path.join(docBackup, docEntry.name);
            fs.renameSync(s, d);
            movedItems.push({ src: s, dst: d });
          }
        }
        continue;
      }
      const src = path.join(appDir, entry.name);
      const dst = path.join(appBackupDir, entry.name);
      fs.renameSync(src, dst);
      movedItems.push({ src, dst });
    }
  }

  console.log("[cap-export] Building Next.js static export for /minor into out/ ...");
  execSync("CAPACITOR_EXPORT=true NEXT_PUBLIC_CAPACITOR=true npx next build --webpack", {
    cwd: webDir,
    stdio: "inherit",
  });

  // Ensure Capacitor's root "/" loads /minor directly
  const outDir = path.join(webDir, "out");
  const minorHtml = path.join(outDir, "minor.html");
  const minorIndexHtml = path.join(outDir, "minor", "index.html");
  const rootIndexHtml = path.join(outDir, "index.html");

  if (fs.existsSync(minorIndexHtml)) {
    fs.copyFileSync(minorIndexHtml, rootIndexHtml);
    console.log("[cap-export] Copied out/minor/index.html -> out/index.html");
  } else if (fs.existsSync(minorHtml)) {
    fs.copyFileSync(minorHtml, rootIndexHtml);
    console.log("[cap-export] Copied out/minor.html -> out/index.html");
  }
} finally {
  for (const item of movedItems.reverse()) {
    if (fs.existsSync(item.dst)) {
      fs.renameSync(item.dst, item.src);
    }
  }
  if (fs.existsSync(backupDir)) {
    fs.rmSync(backupDir, { recursive: true, force: true });
  }
}
