import express from "express";
import path from "path";
import fs from "fs";
import os from "os";
import multer from "multer";
import { createServer as createViteServer } from "vite";

async function startServer() {
  const app = express();
  const PORT = 3000;
  
  // تنظیم پوشه ذخیره‌سازی اطلاعات
  const SAVE_DIR = path.join(process.cwd(), "save");
  const DB_FILE = path.join(SAVE_DIR, "db.json");
  const SHARED_FILES_DIR = path.join(SAVE_DIR, "shared-files");

  // پشتیبانی از بادی‌های بزرگ برای هماهنگ‌سازی کامل دیتابیس کلاینت
  app.use(express.json({ limit: "50mb" }));

  // اطمینان از وجود پوشه save و پوشه فایل‌های اشتراکی
  if (!fs.existsSync(SAVE_DIR)) {
    fs.mkdirSync(SAVE_DIR, { recursive: true });
  }
  if (!fs.existsSync(SHARED_FILES_DIR)) {
    fs.mkdirSync(SHARED_FILES_DIR, { recursive: true });
  }

  // تنظیمات ذخیره‌سازی فایل‌ها با حفظ نام اصلی و جلوگیری از تداخل نام‌ها
  const storage = multer.diskStorage({
    destination: (req, file, cb) => {
      cb(null, SHARED_FILES_DIR);
    },
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname);
      const baseName = path.basename(file.originalname, ext);
      // پاکسازی نام فایل برای سیستم‌عامل‌ها و برطرف کردن کاراکترهای خراب
      const safeName = baseName.replace(/[^a-zA-Z0-9آ-یضصثقفغعهخحجچپگکنتامویژزدذرزطظءآأإؤئۀ\s-_]/g, "");
      cb(null, `${Date.now()}-${safeName}${ext}`);
    }
  });

  const upload = multer({
    storage,
    limits: { fileSize: 250 * 1024 * 1024 } // حداکثر ۲۵۰ مگابایت برای ویدیوها و فایل‌های بزرگ
  });

  // ۱. متد دریافت کل دیتابیس از فایل محلی روی لپ‌تاپ (GET)
  app.get("/api/db", (req, res) => {
    try {
      if (!fs.existsSync(DB_FILE)) {
        // اگر فایل هنوز ساخته نشده دیتابیس پیش‌فرض خالی ارسال می‌شود
        return res.json({ data: {}, lastUpdated: 0 });
      }
      
      const stats = fs.statSync(DB_FILE);
      const rawData = fs.readFileSync(DB_FILE, "utf-8");
      
      let data = {};
      try {
        if (rawData.trim()) {
          data = JSON.parse(rawData);
        }
      } catch (parseError) {
        console.error("خرابی در فایل db.json شناسایی شد. بک‌آپ تهیه شده و دیتابیس بازیابی می‌شود:", parseError);
        const corruptFile = path.join(SAVE_DIR, `db.corrupt.${Date.now()}.json`);
        fs.writeFileSync(corruptFile, rawData, "utf-8");
        // فایل خراب را حذف می‌کنیم تا کلاینت مجدداً بازنویسی کند
        fs.unlinkSync(DB_FILE);
        return res.json({ data: {}, lastUpdated: 0 });
      }
      
      res.json({
        data,
        lastUpdated: stats.mtimeMs
      });
    } catch (error) {
      console.error("Error reading db.json:", error);
      res.status(500).json({ error: "خطا در خواندن فایل پایگاه داده روی سرور لپ‌تاپ" });
    }
  });

  // ۲. متد ذخیره کردن و بروزرسانی دیتابیس در فایل لپ‌تاپ (POST)
  app.post("/api/db", (req, res) => {
    try {
      const { data } = req.body;
      if (!data || typeof data !== "object") {
        return res.status(400).json({ error: "فرمت اطلاعات فرستاده شده معتبر نیست" });
      }

      // ذخیره‌سازی ایمن و اتمیک با فایل موقت و تغییر نام برای جلوگیری از خرابی داده در زمان قطعی برق یا کرش
      const tempFile = `${DB_FILE}.tmp`;
      fs.writeFileSync(tempFile, JSON.stringify(data, null, 2), "utf-8");
      fs.renameSync(tempFile, DB_FILE);
      
      const stats = fs.statSync(DB_FILE);
      res.json({
        success: true,
        lastUpdated: stats.mtimeMs
      });
    } catch (error) {
      console.error("Error writing db.json:", error);
      res.status(500).json({ error: "خطا در نوشتن و ذخیره‌سازی اطلاعات روی لپ‌تاپ" });
    }
  });

  // ۳. متد دریافت آی‌پی‌های شبکه محلی لپ‌تاپ برای اتصال موبایل (GET)
  app.get("/api/network-ips", (req, res) => {
    try {
      const networkInterfaces = os.networkInterfaces();
      const ips: string[] = [];
      
      for (const interfaceName of Object.keys(networkInterfaces)) {
        const interfaces = networkInterfaces[interfaceName];
        if (interfaces) {
          for (const iface of interfaces) {
            // فیلتر کردن آی‌پی‌های نسخه ۴ که داخلی (Loopback) نیستند
            if (iface.family === "IPv4" && !iface.internal) {
              ips.push(iface.address);
            }
          }
        }
      }
      
      res.json({ ips, port: PORT });
    } catch (error) {
      console.error("Error fetching network IPs:", error);
      res.status(500).json({ error: "خطا در دریافت آدرس‌های شبکه محلی" });
    }
  });

  // ۴. دریافت لیست فایل‌های به اشتراک گذاشته شده در شبکه محلی (GET)
  app.get("/api/shared-files", (req, res) => {
    try {
      if (!fs.existsSync(SHARED_FILES_DIR)) {
        return res.json({ files: [] });
      }
      const files = fs.readdirSync(SHARED_FILES_DIR);
      const fileList = files
        .filter(filename => filename !== "." && filename !== "..")
        .map((filename) => {
          const filePath = path.join(SHARED_FILES_DIR, filename);
          const stats = fs.statSync(filePath);
          
          // استخراج نام اصلی (حذف پیشوند تایم‌استمپ از نام فایل ذخیره شده)
          const parts = filename.split("-");
          let originalName = filename;
          if (parts.length > 1 && !isNaN(Number(parts[0]))) {
            originalName = parts.slice(1).join("-");
          }

          return {
            filename,
            originalName,
            size: stats.size,
            uploadedAt: stats.mtimeMs,
          };
        });

      // جدیدترین‌ها اول
      fileList.sort((a, b) => b.uploadedAt - a.uploadedAt);
      res.json({ files: fileList });
    } catch (error) {
      console.error("Error fetching shared files list:", error);
      res.status(500).json({ error: "خطا در دریافت لیست فایل‌های شبکه محلی" });
    }
  });

  // ۵. آپلود یک فایل جدید در شبکه محلی (POST)
  app.post("/api/shared-files/upload", upload.single("file"), (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: "هیچ فایلی برای آپلود فرستاده نشده است" });
      }
      res.json({
        success: true,
        file: {
          filename: req.file.filename,
          originalName: req.file.originalname,
          size: req.file.size,
        }
      });
    } catch (error) {
      console.error("Error uploading file in API:", error);
      res.status(500).json({ error: "خطا در آپلود و ذخیره‌سازی فایل روی سرور" });
    }
  });

  // ۶. دانلود مستقیم یک فایل بارگذاری شده (GET)
  app.get("/api/shared-files/download/:filename", (req, res) => {
    try {
      const filename = req.params.filename;
      const safeFilename = path.basename(filename);
      const filePath = path.join(SHARED_FILES_DIR, safeFilename);

      if (!fs.existsSync(filePath)) {
        return res.status(404).send("فایل مورد نظر روی لپ‌تاپ یافت نشد");
      }

      // بازسازی نام اصلی برای ذخیره شدن در دستگاه گیرنده با نام درست فارسی
      const parts = safeFilename.split("-");
      let originalName = safeFilename;
      if (parts.length > 1 && !isNaN(Number(parts[0]))) {
        originalName = parts.slice(1).join("-");
      }

      const encodedName = encodeURIComponent(originalName);
      res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodedName}`);
      res.sendFile(filePath);
    } catch (error) {
      console.error("Error downloading file:", error);
      res.status(500).send("خطا در بارگیری فایل");
    }
  });

  // ۷. حذف فیزیکی یک فایل از روی سرور لپ‌تاپ (DELETE)
  app.delete("/api/shared-files/:filename", (req, res) => {
    try {
      const filename = req.params.filename;
      const safeFilename = path.basename(filename);
      const filePath = path.join(SHARED_FILES_DIR, safeFilename);

      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
        res.json({ success: true, message: "فایل با موفقیت حذف شد" });
      } else {
        res.status(404).json({ error: "فایل مورد نظر یافت نشد" });
      }
    } catch (error) {
      console.error("Error deleting shared file:", error);
      res.status(500).json({ error: "خطا در حذف فایل از روی لپ‌تاپ" });
    }
  });

  // ادغام هماهنگ با Vite برای سرو کلاینت در توسعه و محصول نهایی
  if (process.env.NODE_ENV !== "production") {
    console.log("Starting server in DEVELOPMENT mode with Vite Middleware...");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    console.log("Starting server in PRODUCTION mode...");
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    // پیدا کردن آی‌پی‌های شبکه محلی برای نمایش لینک‌های کلیک‌شدنی
    const networkInterfaces = os.networkInterfaces();
    const networkLinks: string[] = [];

    for (const interfaceName of Object.keys(networkInterfaces)) {
      const interfaces = networkInterfaces[interfaceName];
      if (interfaces) {
        for (const iface of interfaces) {
          // فیلتر کردن آی‌پی‌های نسخه ۴ که داخلی (Loopback) نیستند
          if (iface.family === "IPv4" && !iface.internal) {
            networkLinks.push(`http://${iface.address}:${PORT}`);
          }
        }
      }
    }

    console.log(`\n  🚀  سرور FocusFlow با موفقیت اجرا شد!\n`);
    console.log(`  ➜  Local:   http://localhost:${PORT}/`);
    
    if (networkLinks.length > 0) {
      networkLinks.forEach((link) => {
        console.log(`  ➜  Network: ${link}/`);
      });
    } else {
      console.log(`  ➜  Network: [آی‌پی شبکه‌ای یافت نشد. مطمئن شوید به وای‌فای متصل هستید]`);
    }
    
    console.log(`  ➜  Database: ${DB_FILE}\n`);
    console.log(`  [نکته: با زدن آدرس‌های بالا در گوشی خود می‌توانید برنامه را مستقیماً هماهنگ کنید]`);
    console.log(`--------------------------------------------------`);
  });
}

startServer();
