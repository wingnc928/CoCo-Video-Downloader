#!/usr/bin/env python3
"""CoCo-Video-Downloader Server v1.2 - Browser Extension Backend"""

from flask import Flask, request, jsonify
from flask_cors import CORS
import subprocess
import threading
import os
import sys
import json
import uuid
import shutil
from pathlib import Path
from datetime import datetime
import urllib.parse
import re
import psutil

app = Flask(__name__)
CORS(app)

SETTINGS_FILE = Path(__file__).parent / "settings.json"
DOWNLOADS = {}
cookies_lock = threading.Lock()


def load_settings():
    if SETTINGS_FILE.exists():
        try:
            with open(SETTINGS_FILE, encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            pass
    return {
        "download_dir": str(Path.home() / "Downloads"),
        "format": "best",
        "port": 18080,
        "proxy": ""
    }


SETTINGS = load_settings()


def save_settings():
    try:
        with open(SETTINGS_FILE, "w", encoding="utf-8") as f:
            json.dump(SETTINGS, f, indent=2)
    except Exception as e:
        print("[WARN] Failed to save settings:", e)


def find_ytdlp():
    local_candidates = [
        Path(__file__).parent / "yt-dlp.exe",
        Path(__file__).parent / "yt-dlp",
        Path(sys.executable).parent / "yt-dlp.exe",
        Path(sys.executable).parent / "yt-dlp",
    ]
    for c in local_candidates:
        if c.exists():
            return str(c)

    ytdlp = shutil.which("yt-dlp") or shutil.which("yt-dlp.exe")
    if ytdlp:
        return ytdlp

    candidates = [
        Path.home() / "Downloads" / "yt-dlp.exe",
        Path.home() / "Downloads" / "yt-dlp",
    ]
    for p in sys.path:
        pp = Path(p)
        if pp.name == "Scripts" or "site-packages" in str(pp):
            candidates.append(pp / "yt-dlp.exe")
            candidates.append(pp / "yt-dlp")
    for c in candidates:
        if c.exists():
            return str(c)
    return "yt-dlp"


import re # 确保引入正则模块，用于过滤非法文件名字符

# 注意这里：函数定义现在接收 4 个参数了，最后增加了一个 custom_title=""
def build_cmd(url, fmt, save_dir, custom_title="", job_id=""):
    exe = find_ytdlp()
    current_dir = Path(__file__).parent
    plugins_dir = current_dir / "plugins"
    cookies_file = current_dir / "you.txt"
    if job_id:
        job_cookies = current_dir / f"cookies_{job_id}.txt"
        if job_cookies.exists():
            cookies_file = job_cookies

    # ============================================================
    # 【核心升级】在命令初始化时，硬编码追加 1000+ 网站高兼容容错与分片重试参数
    # ============================================================
    cmd = [
        exe, url, 
        "--newline", 
        "--no-warnings", 
        "--no-color", 
        "--no-playlist",
        "--no-check-certificates",     # 1. 忽略所有小众、第三方 CDN 证书过期报错
        "--ignore-errors",             # 2. 遇到部分非标准分片失败时，强行跳过继续下载，绝不报死
        "--socket-timeout", "30",      # 3. 设置 30 秒网络连接超时
        "--retries", "10",             # 4. 遇到网络波动自动重试 10 次
        "--fragment-retries", "10",    # 5. 分片重试 10 次，防止 YouTube 等平台中途网络丢包
        "--retry-sleep", "fragment:5"
    ]

    proxy = SETTINGS.get("proxy", "").strip()
    if proxy:
        cmd.extend(["--proxy", proxy])
        print(f"[INFO] Using proxy: {proxy}")

    if plugins_dir.exists():
        cmd.extend(["--plugin-dirs", str(plugins_dir)])
        for sub in plugins_dir.iterdir():
            if sub.is_dir() and (sub / "yt_dlp_plugins").exists():
                cmd.extend(["--plugin-dirs", str(sub)])

    # 强化请求头与动态来源页（Referer），防止被识别为无头脚本
    cmd.extend([
        "--user-agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
        "--referer", url
    ])

    if "tiktok.com" in url:
        cmd.extend([
            "--referer", "https://www.tiktok.com/",
            "--impersonate", "chrome"
        ])

    # 针对 YouTube/DASH 禁用多线程并发分片，避免触发 YouTube CDN 的 901/403 断流报错
    if "youtube.com" not in url and "youtu.be" not in url:
        cmd.extend(["--concurrent-fragments", "3"])
    
    # FFmpeg 探测：优先使用 backend/ffmpeg.exe，若无则探查系统 PATH 中的 ffmpeg
    ffmpeg_exe = current_dir / "ffmpeg.exe"
    if ffmpeg_exe.exists():
        cmd.extend(["--ffmpeg-location", str(ffmpeg_exe)])
    elif shutil.which("ffmpeg"):
        cmd.extend(["--ffmpeg-location", shutil.which("ffmpeg")])

    # 强制合成输出格式为 mp4（确保音视频下载完成后自动调用 ffmpeg 合成为单一 mp4 文件）
    cmd.extend(["--merge-output-format", "mp4"])

# ============================================================
    # 【智能分流防锁防死防连累策略】
    # ============================================================
    # 1. 只有国内像腾讯视频这类死活卡0%、防爬和鉴权极度敏感的硬骨头平台，才动用克隆浏览器数据库的特权参数
    if "qq.com" in url:
        # 针对腾讯视频，这里使用官方针对 Windows 独占锁的钥匙扩展包 brave:+passwd
        cmd.extend(["--cookies-from-browser", "brave:+passwd"])
    
    # 2. 对于B站、YouTube、抖音、TikTok、头条等原本就不需要死磕物理数据库的站点：
    # 恢复原有的纯净文本传递逻辑即可，彻底免除“Could not copy”由于浏览器没关导致的连带死锁！
    elif cookies_file.exists():
        cmd.extend(["--cookies", str(cookies_file)])
    
    if "youtube.com" in url or "youtu.be" in url or "tiktok.com" in url:
        deno_exe = current_dir / "deno.exe"
        if not deno_exe.exists():
            deno_in_path = shutil.which("deno") or shutil.which("deno.exe")
            if deno_in_path:
                deno_exe = Path(deno_in_path)
        if deno_exe.exists():
            cmd.extend(["--js-runtimes", f"deno:{str(deno_exe)}"])
            cmd.extend(["--remote-components", "ejs:github"])

    if fmt == "720p":
        cmd.extend(["-f", "bestvideo[height<=720][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=720]+bestaudio/best[height<=720]/best"])
    elif fmt == "4k" or fmt == "2160p":
        cmd.extend(["-f", "bestvideo+bestaudio/best"])
    elif fmt == "mp3":
        cmd.extend(["-x", "--audio-format", "mp3", "--audio-quality", "0"])
    else:
        # 默认与 Best Quality 策略：优先 1080p 高清流，兼具画质与超高稳定性（彻底避免 YouTube CDN 对 4K 2160p 极速大文件发 500 断流）
        cmd.extend(["-f", "bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=1080]+bestaudio/best[height<=1080]/bestvideo+bestaudio/best"])

    # 强制接管 yt-dlp 的底层物理文件命名！剥夺它抓取乱码的权力
    def is_invalid_title(t):
        if not t or t == "-":
            return True
        t_clean = t.strip()
        # 过滤纯数字、时长 (0:15)、点赞/播放数 (如 126.8K, 10K, 425K, 183.5K, 1.2M, 15万, ♡ 126.8K)
        if re.match(r'^[\s♡♥❤likes]*\d+(\.\d+)?[KMBkmb万次]?$', t_clean, re.I):
            return True
        if re.match(r'^\d+(\.\d+)?[KMBkmb万次]?$', t_clean, re.I):
            return True
        if re.match(r'^\d{1,2}:\d{2}(:\d{2})?$', t_clean):
            return True
        if re.match(r'^\d+$', t_clean):
            return True
        if re.match(r'^\d{1,2}[hdmy]$', t_clean, re.I):
            return True
        if re.search(r'\(\d+\+?\)\s*Facebook', t_clean, re.I) or t_clean in ["Facebook", "Reels", "Watch"]:
            return True
        if re.match(r'^\d{1,2}\s*(分钟|小时|天|周|月|年|mins?|hours?|days?|w|y)\s*(前|ago)?$', t_clean, re.I):
            return True
        if re.match(r'^\d{1,2}[天日hmdyw年]$', t_clean, re.I):
            return True
        if t_clean.endswith(" / X") or t_clean.endswith(" / Twitter") or t_clean in ["Home", "Explore", "Notifications", "X", "Twitter", "Home / X", "Explore / X", "Instagram", "Instagram Reel", "Instagram Reels", "Twitch", "Twitch.tv", "Twitch Live"]:
            return True
        if t_clean.startswith("TikTok视频_") or t_clean.startswith("快手作品_") or t_clean.startswith("视频作品_") or t_clean.startswith("推荐视频_") or t_clean.startswith("Twitter_") or t_clean.startswith("Facebook_Video_") or t_clean.startswith("Facebook视频") or t_clean.startswith("Instagram_") or t_clean.startswith("Twitch_"):
            return True
        return False

    if custom_title and not is_invalid_title(custom_title):
        safe_title = re.sub(r'[\\/*?:"<>|]', "", custom_title).strip()
        safe_title = safe_title[:80].strip()
        if not safe_title:
            safe_title = "%(title)s"
    else:
        safe_title = "%(title)s"
        
    # 同名文件检测与自动编号重命名机制：如已存在“标题.mp4”，则自动命名为“标题 (1).mp4”、“标题 (2).mp4”
    if safe_title != "%(title)s":
        base_name = safe_title
        target_title = base_name
        counter = 1
        
        def file_exists(name):
            for ext in [".mp4", ".mkv", ".webm", ".flv", ".avi", ".ts", ".mp3", ".m4a", ".part", ".ytdl"]:
                if os.path.exists(os.path.join(save_dir, f"{name}{ext}")):
                    return True
            return False

        while file_exists(target_title):
            target_title = f"{base_name} ({counter})"
            counter += 1

        out_tpl = os.path.join(save_dir, f"{target_title}.%(ext)s")
    else:
        out_tpl = os.path.join(save_dir, "%(title)s.%(ext)s")
        
    cmd.extend(["-o", out_tpl])
    return cmd


def parse_line(line):
    line = line.strip()
    if not line:
        return None, None, None, None

    pct = None
    speed = None
    eta = None
    title = None

    if "[download]" in line and "%" in line:
        try:
            parts = line.split()
            for p in parts:
                if "%" in p:
                    pct = float(p.replace("%", ""))
                    break
        except Exception:
            pass

    if " at " in line and "/s" in line:
        try:
            at_idx = line.index(" at ")
            rest = line[at_idx + 4:].strip()
            parts2 = rest.split()
            for p in parts2:
                if "/s" in p:
                    speed = p
                    break
        except Exception:
            pass

    if "ETA " in line:
        try:
            eta_idx = line.index("ETA ")
            eta = line[eta_idx + 4:eta_idx + 9].strip()
        except Exception:
            pass

    if "Destination:" in line:
        try:
            dest = line.split("Destination:", 1)[1].strip()
            title = Path(dest).stem
        except Exception:
            pass

    return pct, speed, eta, title


def download_worker(job_id, url, fmt, save_dir, custom_title=""):
    DOWNLOADS[job_id] = {
        "status": "Starting",
        "progress": 0.0,
        "title": custom_title if custom_title else "-",
        "speed": "-",
        "eta": "-",
        "url": url,
        "started": datetime.now().isoformat(),
        "error": None
    }

    if not os.path.isdir(save_dir):
        try:
            os.makedirs(save_dir, exist_ok=True)
        except Exception as e:
            DOWNLOADS[job_id]["status"] = "Error"
            DOWNLOADS[job_id]["error"] = "Cannot create directory: " + str(e)
            return

    try:
        cmd = build_cmd(url, fmt, save_dir, custom_title, job_id)
        print(f"[INFO] Executing command: {' '.join(cmd)}")

        try:
            # 【经验操作】移除 text=True 和 encoding，直接读取最原始的底层字节流 (Bytes)
            proc = subprocess.Popen(
                cmd,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                bufsize=1
            )
            DOWNLOADS[job_id]["status"] = "Downloading"
            DOWNLOADS[job_id]["pid"] = proc.pid

            # 遍历字节流
            for raw_line in proc.stdout:
                # 【动态双盲解码】先尝试标准 UTF-8 解码；若捕获异常，则退回 Windows 默认的 GBK 解码
                try:
                    line = raw_line.decode('utf-8')
                except UnicodeDecodeError:
                    line = raw_line.decode('gbk', errors='ignore')

                if "ERROR:" in line or "WARNING:" in line:
                    print(f"[yt-dlp Backend Output] {line.strip()}")
                    DOWNLOADS[job_id]["error"] = line.strip()

                pct, speed, eta, title = parse_line(line)
                if pct is not None:
                    DOWNLOADS[job_id]["progress"] = pct
                if speed:
                    DOWNLOADS[job_id]["speed"] = speed
                if eta:
                    DOWNLOADS[job_id]["eta"] = eta
                    
                if title and (DOWNLOADS[job_id]["title"] == "-" or not DOWNLOADS[job_id]["title"]):
                    DOWNLOADS[job_id]["title"] = title
                        
                if "has already been downloaded" in line:
                    DOWNLOADS[job_id]["status"] = "Completed"
                    DOWNLOADS[job_id]["progress"] = 100.0

            proc.wait()
            if proc.returncode == 0:
                if DOWNLOADS[job_id]["status"] != "Cancelled":
                    DOWNLOADS[job_id]["status"] = "Completed"
                    DOWNLOADS[job_id]["progress"] = 100.0
                print(f"[SUCCESS] Job {job_id} finished successfully.")
            else:
                if DOWNLOADS[job_id]["status"] != "Cancelled":
                    DOWNLOADS[job_id]["status"] = "Error"
                print(f"[ERROR] Job {job_id} failed with exit code {proc.returncode}")

        except FileNotFoundError:
            DOWNLOADS[job_id]["status"] = "Error"
            DOWNLOADS[job_id]["error"] = "yt-dlp not found. Place yt-dlp.exe in Downloads or this folder."
        except Exception as e:
            DOWNLOADS[job_id]["status"] = "Error"
            DOWNLOADS[job_id]["error"] = str(e)
    finally:
        try:
            job_cookies = Path(__file__).parent / f"cookies_{job_id}.txt"
            if job_cookies.exists():
                job_cookies.unlink()
                print(f"[INFO] Cleaned up temporary cookies file cookies_{job_id}.txt")
        except Exception as e:
            print(f"[WARN] Failed to delete cookies_{job_id}.txt:", e)


@app.route("/health", methods=["GET"])
def health():
    return jsonify({"status": "ok", "ytdlp": find_ytdlp()})


@app.route("/download", methods=["POST"])
def start_download():
    data = request.json or {}
    url = data.get("url", "").strip()
    
    # Instagram 链接清洗：规范化 /reels/, /reel/, /p/, /tv/ 为标准链接
    if "instagram.com" in url:
        match = re.search(r'instagram\.com/(?:reel|reels|p|tv|share/r|share/p)/([a-zA-Z0-9_-]+)', url)
        if match:
            url = f"https://www.instagram.com/reel/{match.group(1)}/"
            print(f"[INFO] Cleaned Instagram URL to: {url}")
            
    # Twitter / X 链接清洗：去除 /analytics, /photo/1, /video/1 等后缀，还原为干净的标准推文 URL
    if "twitter.com" in url or "x.com" in url:
        match = re.search(r'(?:twitter\.com|x\.com)/([a-zA-Z0-9_]+)/status/(\d+)', url)
        if match:
            url = f"https://x.com/{match.group(1)}/status/{match.group(2)}"
            print(f"[INFO] Cleaned Twitter/X URL to: {url}")
    if "douyin.com" in url and "modal_id=" in url:
        match = re.search(r'modal_id=(\d+)', url)
        if match:
            url = f"https://www.douyin.com/video/{match.group(1)}"
            print(f"[INFO] Cleaned Douyin URL to: {url}")

    # TikTok 链接清洗与检测：防止直接对主页/Feed 发起无法下载的请求
    if "tiktok.com" in url:
        if "modal_id=" in url:
            match = re.search(r'modal_id=(\d+)', url)
            if match:
                user_match = re.search(r'(@[a-zA-Z0-9_\.]+)', url)
                user_str = user_match.group(1) if user_match else "@user"
                url = f"https://www.tiktok.com/{user_str}/video/{match.group(1)}"
                print(f"[INFO] Cleaned TikTok URL to: {url}")
        
        # 如果是 TikTok 主页/语言入口/Feed 页，且不含具体视频 ID，拒绝非法任务
        if not re.search(r'/(?:video|v|photo)/|\d{18,22}', url) and not any(k in url for k in ["vt.tiktok.com", "vm.tiktok.com", "/t/"]):
            return jsonify({"error": "Unsupported TikTok URL: Please click into a specific video post."}), 400

    fmt = data.get("format", SETTINGS.get("format", "best"))
    save_dir = data.get("save_dir", SETTINGS.get("download_dir", str(Path.home() / "Downloads")))
    
    # 接收前端传过来的安全密文，在 Python 内部以严格的 UTF-8 进行解码还原
    raw_title = data.get("title", "").strip()
    custom_title = urllib.parse.unquote(raw_title) if raw_title else ""

    job_id = str(uuid.uuid4())[:8]

    cookie_data = data.get("cookie_data", "").strip()
    if cookie_data:
        try:
            cookies_file = Path(__file__).parent / f"cookies_{job_id}.txt"
            with open(cookies_file, "w", encoding="utf-8") as f:
                f.write(cookie_data)
            print(f"[INFO] Successfully updated cookies_{job_id}.txt with hot cookies from extension.")
        except Exception as e:
            print(f"[WARN] Failed to write cookies_{job_id}.txt:", e)

        try:
            with cookies_lock:
                you_file = Path(__file__).parent / "you.txt"
                with open(you_file, "w", encoding="utf-8") as f:
                    f.write(cookie_data)
            print("[INFO] Successfully updated you.txt with hot cookies from extension.")
        except Exception as e:
            print("[WARN] Failed to write you.txt:", e)

    if not url:
        return jsonify({"error": "No URL provided"}), 400
    if not url.startswith(("http://", "https://")):
        return jsonify({"error": "Invalid URL"}), 400
        
    t = threading.Thread(target=download_worker, args=(job_id, url, fmt, save_dir, custom_title), daemon=True)
    t.start()
    return jsonify({"job_id": job_id, "status": "started"})


@app.route("/progress/<job_id>", methods=["GET"])
def get_progress(job_id):
    return jsonify(DOWNLOADS.get(job_id, {"status": "Unknown"}))


@app.route("/jobs", methods=["GET"])
def get_jobs():
    return jsonify(DOWNLOADS)


@app.route("/settings", methods=["GET"])
def get_settings():
    return jsonify(SETTINGS)


@app.route("/settings", methods=["POST"])
def update_settings():
    global SETTINGS
    data = request.json or {}
    SETTINGS.update(data)
    save_settings()
    return jsonify(SETTINGS)

@app.route("/select_folder", methods=["POST"])
def select_folder():
    try:
        # 使用独立的 python 进程运行 tkinter 文件对话框，避开 Flask 多线程带来的 GUI 主线程限制
        import sys
        
        python_exe = sys.executable
        inline_code = (
            "import tkinter as tk; from tkinter import filedialog; "
            "root=tk.Tk(); root.withdraw(); root.attributes('-topmost', True); "
            "import os; path = filedialog.askdirectory(title='选择视频保存目录'); "
            "print(path.strip() if path else '')"
        )
        
        cmd = [python_exe, "-c", inline_code]
        
        # Windows 下隐藏 CMD 窗口
        startupinfo = None
        if sys.platform == "win32":
            startupinfo = subprocess.STARTUPINFO()
            startupinfo.dwFlags |= subprocess.STARTF_USESHOWWINDOW
            
        res = subprocess.run(
            cmd, 
            stdout=subprocess.PIPE, 
            stderr=subprocess.PIPE, 
            text=True, 
            startupinfo=startupinfo, 
            timeout=120
        )
        
        folder_path = res.stdout.strip()
        if folder_path:
            folder_path = os.path.normpath(folder_path)
            return jsonify({"status": "success", "folder": folder_path})
        else:
            return jsonify({"status": "cancelled", "folder": ""})
            
    except Exception as e:
        print("[ERROR] Failed to open folder picker process:", e)
        return jsonify({"status": "error", "error": str(e)}), 500

@app.route("/job_action", methods=["POST"])
def job_action():
    data = request.json or {}
    job_id = data.get("job_id")
    action = data.get("action")
    
    job = DOWNLOADS.get(job_id)
    if not job:
        return jsonify({"error": "Job not found"}), 404

    # 1. 针对失败/已取消/已完成任务的重试逻辑
    if action == "retry":
        url = job.get("url", "").strip()
        if not url:
            return jsonify({"error": "Job has no URL"}), 400

        fmt = SETTINGS.get("format", "best")
        save_dir = SETTINGS.get("download_dir", str(Path.home() / "Downloads"))
        custom_title = job.get("title", "")
        if custom_title == "-":
            custom_title = ""

        # 重置任务状态
        job["status"] = "Starting"
        job["progress"] = 0.0
        job["error"] = None
        job["speed"] = "-"
        job["eta"] = "-"
        job["started"] = datetime.now().isoformat()

        t = threading.Thread(target=download_worker, args=(job_id, url, fmt, save_dir, custom_title), daemon=True)
        t.start()
        print(f"[INFO] Retrying job {job_id} for URL: {url}")
        return jsonify({"status": "success", "job_status": "Starting"})

    # 2. 针对运行中任务的 pause / resume / cancel 控制
    pid = job.get("pid")
    if not pid:
        return jsonify({"error": "PID not found for active job"}), 404

    try:
        p = psutil.Process(pid)
        if action == "pause":
            p.suspend()
            job["status"] = "Paused"
        elif action == "resume":
            p.resume()
            job["status"] = "Downloading"
        elif action == "cancel":
            job["status"] = "Cancelled"
            # 级联关闭 yt-dlp 及其拉起的 ffmpeg 子进程
            for child in p.children(recursive=True):
                try: child.kill() 
                except: pass
            p.kill()
        return jsonify({"status": "success", "job_status": job["status"]})
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route("/cancel_all", methods=["POST"])
def cancel_all():
    count = 0
    for job_id, job in DOWNLOADS.items():
        if job["status"] in ["Downloading", "Starting", "Paused"]:
            if job.get("pid"):
                try:
                    p = psutil.Process(job["pid"])
                    job["status"] = "Cancelled"
                    for child in p.children(recursive=True):
                        try: child.kill() 
                        except: pass
                    p.kill()
                    count += 1
                except:
                    pass
    return jsonify({"status": "success", "cancelled_count": count})

if __name__ == "__main__":
    print("=" * 50)
    print("  CoCo-Video-Downloader Server  ")
    print("=" * 50)
    print("  Server:   http://127.0.0.1:" + str(SETTINGS["port"]))
    print("  yt-dlp:   " + find_ytdlp())
    print("  Download: " + SETTINGS["download_dir"])
    print("=" * 50)
    print("  Press Ctrl+C to stop")
    print("=" * 50)
    print()
    try:
        app.run(host="127.0.0.1", port=SETTINGS["port"], threaded=True, debug=False)
    except KeyboardInterrupt:
        print("\n[Server stopped]")