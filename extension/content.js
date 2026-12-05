// content.js - 针对多平台深度重构的纯净嗅探引擎

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "scan_videos") {
    
    const currentHost = window.location.hostname;
    const currentUrl = window.location.href;

    // 全局直播流检测机制
    const isLiveDouyin = currentHost.includes("douyin.com") && (
      currentUrl.includes("live.douyin.com") || 
      currentUrl.includes("/live/") ||
      !!document.querySelector('[data-e2e="live-room"]') || 
      !!document.querySelector('.slider-video-itemActive [class*="live"]') ||
      !!document.querySelector('[data-e2e="feed-active-video"] [class*="live"]') ||
      !!document.querySelector('.xgplayer-is-live') ||
      !!document.querySelector('.living-container') ||
      !!(document.querySelector('.slider-video-itemActive') && (document.querySelector('.slider-video-itemActive').innerText || "").includes("直播中")) ||
      !!(document.querySelector('[data-e2e="feed-active-video"]') && (document.querySelector('[data-e2e="feed-active-video"]').innerText || "").includes("直播中"))
    );

    const isLiveBilibili = currentHost.includes("bilibili.com") && (
      currentUrl.includes("live.bilibili.com") || 
      !!document.querySelector('.live-room-app') || 
      !!document.querySelector('#player-ctnr[class*="live"]')
    );

    const isLiveYoutube = currentHost.includes("youtube.com") && (
      currentUrl.includes("/live") || 
      !!document.querySelector('.ytp-live') || 
      !!document.querySelector('.ytp-live-badge')
    );

    const isGenericLive = currentUrl.includes('/live/') || currentUrl.includes('/live-stream');

    if (isLiveDouyin || isLiveBilibili || isLiveYoutube || isGenericLive) {
      sendResponse({ error: "当前内容为直播流，系统不支持直播实时下载！" });
      return true;
    }

    // ==========================================
    // 全局核心视频数据缓存与智能去噪匹配引擎
    // ==========================================
    const videoMap = new Map();

    // 清洗文本的辅助函数
    const cleanText = (text) => {
      if (!text) return "";
      return text.replace(/\s+/g, " ")
                 .replace(/[\\/*?:"<>|\n\r]/g, "")
                 .trim();
    };

    // 智能获取元素的标题（按 DOM 文档流收集文本，过滤 SVG 代码与 UI 冗余项）
    const getElementTitle = (el) => {
      if (!el) return "";

      const textNodes = [];
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
        acceptNode: function(node) {
          if (!node || !node.parentElement) return NodeFilter.FILTER_REJECT;
          const parentTag = node.parentElement.tagName.toUpperCase();
          if (['SCRIPT', 'STYLE', 'SVG', 'PATH', 'G', 'SYMBOL', 'USE'].includes(parentTag)) {
            return NodeFilter.FILTER_REJECT;
          }
          if (node.parentElement.closest('svg') || node.parentElement.closest('button')) {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        }
      }, false);

      let node;
      while (node = walk.nextNode()) {
        const val = node.nodeValue.trim();
        if (val.length >= 2 && 
            !/fill-rule|nonzero|currentColor|path|d=M|xmlns/i.test(val) &&
            !/^[\s♡♥❤likes]*\d+(\.\d+)?[KMBkmb万次]?$/i.test(val) &&
            !/^\d+(\.\d+)?[KMBkmb万次]?$/i.test(val) && 
            !/^\(\d+\+?\)\s*Facebook$/i.test(val) &&
            !/^Instagram(?:\s*•.*)?$/i.test(val) &&
            !/^\d{1,2}[天日hmdyw年]$/i.test(val) &&
            !/^\d{1,2}\s*(分钟|小时|天|周|月|年|mins?|hours?|days?|w|y)\s*(前|ago)?$/i.test(val) &&
            !/^(播放|赞|评论|分享|万|直播|时长|作者|订阅|关注|抖音|Bilibili|哔哩哔哩|YouTube|Downloader|今日头条|头条)$/i.test(val) &&
            !/^\d{1,2}:\d{2}(:\d{2})?$/.test(val) &&
            !/年前|月前|天前|小时前|分钟前|秒前|刚刚|昨天|前天/i.test(val) &&
            !/^\d{2,4}[-/.年]\d{1,2}[-/.月]\d{1,2}/.test(val) &&
            !/^\d{1,2}[-/.月]\d{1,2}/.test(val) &&
            !/\d+\s*(秒|s)\s*后(即将)?播放/i.test(val)) {
          textNodes.push(val);
        }
      }

      if (textNodes.length > 0) {
        // 顺序拼接 DOM 中的文本，保留完整的描述标题
        const combined = textNodes.join(" ").replace(/\s+/g, " ").trim();
        if (combined.length >= 2 && !/fill-rule|currentColor/i.test(combined)) {
          return cleanText(combined);
        }
      }

      const img = el.querySelector('img');
      if (img && img.alt && img.alt.trim().length > 2) {
        return cleanText(img.alt);
      }

      return "";
    };

    const primaryVideoUrls = new Set();

    const addVideo = (url, title, isPrimary = false) => {
      if (!url) return;
      
      // 解析相对 URL 路径为绝对路径
      let cleanUrl = url.trim();
      if (cleanUrl.startsWith('//')) {
        cleanUrl = window.location.protocol + cleanUrl;
      } else if (cleanUrl.startsWith('/')) {
        cleanUrl = window.location.origin + cleanUrl;
      }
      
      // 清洗标题
      let cleanTitle = title ? cleanText(title) : "";
      cleanTitle = cleanTitle.replace(/^\(\d+\+?\)\s*/, "").replace(/^(?:Facebook|Instagram(?:\s*•.*)?)$/i, "").trim();
      const isCountTitle = /^[\s♡♥❤likes]*\d+(\.\d+)?[KMBkmb万次]?$/i.test(cleanTitle) || 
                           /^\d+(\.\d+)?[KMBkmb万次]?$/i.test(cleanTitle) ||
                           /^\d{1,2}[天日hmdyw年]$/i.test(cleanTitle) ||
                           /^\d{1,2}\s*(分钟|小时|天|周|月|年|mins?|hours?|days?|w|y)\s*(前|ago)?$/i.test(cleanTitle);
      if (!cleanTitle || cleanTitle.length < 2 || isCountTitle) {
        const matchId = cleanUrl.match(/(?:short-video|photo|video|detail|group|modal_id=|\/v\/|\/video\/|photoId=|\/status\/|reel\/|reels\/|p\/|tv\/)([a-zA-Z0-9_-]+)/i);
        const vid = matchId ? matchId[1] : (videoMap.size + 1).toString();
        cleanTitle = cleanUrl.includes('instagram.com') ? `Instagram_${vid}` : `Facebook_Video_${vid}`;
      }

      // 过滤常见噪音页标题
      if (/广告|协议|隐私|反馈|版权|登录|注册|全部|客户端/i.test(cleanTitle)) return;

      const isCurrentNumeric = /^\d+$/.test(cleanTitle);
      const isCurrentTime = /^\d{1,2}\d{2}$/.test(cleanTitle);
      const isCurrentGeneric = cleanTitle.startsWith('推荐视频_') || cleanTitle.startsWith('视频_') || cleanTitle.startsWith('短视频_') || cleanTitle.startsWith('视频作品_');
      
      if (isPrimary) {
        // 主播放器提取的权威标题：强制写入并锁定，禁止后续侧边栏扫描覆盖！
        primaryVideoUrls.add(cleanUrl);
        videoMap.set(cleanUrl, cleanTitle);
        return;
      }

      // 如果该视频 URL 已经被主播放器标记为权威标题，绝不允许侧边栏或推荐卡片覆盖！
      if (primaryVideoUrls.has(cleanUrl)) {
        return;
      }

      if (!videoMap.has(cleanUrl)) {
        videoMap.set(cleanUrl, cleanTitle);
      } else {
        const existingTitle = videoMap.get(cleanUrl);
        const isExistingNumeric = /^\d+$/.test(existingTitle);
        const isExistingTime = /^\d{1,2}\d{2}$/.test(existingTitle);
        const isExistingGeneric = existingTitle.startsWith('推荐视频_') || existingTitle.startsWith('视频_') || existingTitle.startsWith('短视频_') || existingTitle.startsWith('视频作品_');
        let override = false;
        
        if ((isExistingGeneric || isExistingNumeric || isExistingTime) && (!isCurrentGeneric && !isCurrentNumeric && !isCurrentTime)) {
          override = true;
        } else if (!isCurrentNumeric && !isCurrentTime && !isCurrentGeneric) {
          // 如果后续扫描到了更详细丰富的全量描述（如包含 #、|、《》或字数明显更长），自动升级标题
          if (cleanTitle.length > existingTitle.length + 4 && (cleanTitle.includes('#') || cleanTitle.includes('|') || cleanTitle.includes('《') || /第\d+集/.test(cleanTitle))) {
            override = true;
          }
        }
        
        if (override) {
          videoMap.set(cleanUrl, cleanTitle);
        }
      }
    };

    // ==========================================
    // 1. 抖音特化全闭环通道
    // ==========================================
    if (currentHost.includes("douyin.com")) {
      const isLive = document.querySelector('[data-e2e="live-room"]') || 
                     document.querySelector('.slider-video-itemActive [class*="live"]') ||
                     document.querySelector('[data-e2e="feed-active-video"] [class*="live"]');
                     
      if (isLive) {
        sendResponse({ error: "当前内容为直播流，系统不支持直播实时下载！" });
        return true;
      }

      const executeDouyin = () => {
        // A. 提取当前主播放视频标题（优先提炼全量描述文本）
        let pageTitle = "";
        try {
          const selectors = [
            '[data-e2e="feed-active-video"] [data-e2e="video-desc"]',
            '.slider-video-itemActive [data-e2e="video-desc"]',
            '[data-e2e="video-desc"]',
            '[class*="video-desc"]',
            '[class*="video-info"] [class*="title"]',
            '.video-info-detail .video-title',
            'h1[class*="title"]'
          ];
          
          for (const selector of selectors) {
            const nodes = document.querySelectorAll(selector);
            for (const node of nodes) {
              // 关键修缮：绝对排除右侧推荐栏、侧边栏及评论区中的节点，防止抓到第65集等卡片标题
              if (node.closest('[class*="sidebar"]') || node.closest('[class*="recommend"]') || node.closest('[class*="comment"]') || node.closest('[class*="right"]')) {
                continue;
              }
              let text = (node.innerText || node.textContent || "").trim();
              text = text.replace(/展开|收起|@\S+/g, "").trim();
              if (text && text.length > 2 && !/^[\d\s\W]+$/.test(text)) {
                pageTitle = text;
                break;
              }
            }
            if (pageTitle) break;
          }

          if (!pageTitle || pageTitle.length < 3) {
            const candNodes = document.querySelectorAll('span[class*="title"], div[class*="desc"], p[class*="desc"], h1, h2');
            for (const cand of candNodes) {
              if (cand.closest('[class*="sidebar"]') || cand.closest('[class*="recommend"]') || cand.closest('[class*="comment"]') || cand.closest('[class*="right"]')) {
                continue;
              }
              const text = (cand.innerText || "").trim();
              if ((text.includes('#') || /第\d+集/.test(text)) && text.length > 4 && text.length < 250) {
                pageTitle = text.replace(/展开|收起/g, "").trim();
                break;
              }
            }
          }
        } catch (e) {}

        if (!pageTitle || pageTitle.length < 3) {
          let fallback = document.title || "";
          fallback = fallback.replace(/\s+-\s+抖音.*/i, "")
                             .replace(/ - 抖音.*/i, "")
                             .replace(/_抖音.*/i, "")
                             .replace(/ - 哔哩哔哩.*/i, "")
                             .replace(/_哔哩哔哩.*/i, "")
                             .replace(/ - YouTube.*/i, "")
                             .trim();
          if (fallback && fallback.length > 2 && !/抖音|Bilibili|哔哩哔哩|YouTube/i.test(fallback)) {
            pageTitle = fallback;
          }
        }
        
        pageTitle = pageTitle.replace(/[\\/*?:"<>|\n\r]/g, "").substring(0, 80).trim();
        if (!pageTitle) pageTitle = "抖音视频";

        // 基础当前播放任务入队 (通用支持 /video/、/note/、modal_id= 以及 /user/ 页面弹窗下的 vid=)
        const isCurrentUrlVideo = currentUrl.includes('/video/') || currentUrl.includes('/note/') || currentUrl.includes('modal_id=') || currentUrl.includes('vid=');
        if (isCurrentUrlVideo) {
          let cleanCurrentUrl = currentUrl;
          const currentVidMatch = currentUrl.match(/vid=(\d+)/);
          const currentModalMatch = currentUrl.match(/modal_id=(\d+)/);
          const currentVideoMatch = currentUrl.match(/(?:video|note)\/(\d+)/);
          
          if (currentVidMatch && currentVidMatch[1]) {
            cleanCurrentUrl = `https://www.douyin.com/video/${currentVidMatch[1]}`;
          } else if (currentModalMatch && currentModalMatch[1]) {
            cleanCurrentUrl = `https://www.douyin.com/video/${currentModalMatch[1]}`;
          } else if (currentVideoMatch && currentVideoMatch[1]) {
            cleanCurrentUrl = `https://www.douyin.com/video/${currentVideoMatch[1]}`;
          }
          addVideo(cleanCurrentUrl, pageTitle, true);
        }

        // 1. 扫描所有 a 标签（全域匹配 vid=, modal_id=, /video/ 及长数字指纹）
        const aTags = document.querySelectorAll('a');
        aTags.forEach(a => {
          let url = a.href || a.getAttribute('data-href') || a.getAttribute('href') || "";
          let videoId = "";
          const vidMatch = url.match(/vid=(\d+)/);
          const modalMatch = url.match(/modal_id=(\d+)/);
          const pathMatch = url.match(/(?:video|note)\/(\d+)/);
          const digitMatch = url.match(/\b(\d{18,22})\b/);
          
          if (vidMatch) videoId = vidMatch[1];
          else if (modalMatch) videoId = modalMatch[1];
          else if (pathMatch) videoId = pathMatch[1];
          else if (digitMatch) videoId = digitMatch[1];

          if (videoId) {
            const videoUrl = `https://www.douyin.com/video/${videoId}`;
            // 核心修缮：从节点的父级向上寻径寻找真正的外层卡片容器，跳过节点自身
            const parentContext = a.parentElement || a;
            const cardWrapper = parentContext.closest('[class*="item" i], [class*="card" i], [class*="video" i], li') || parentContext;
            let title = getElementTitle(cardWrapper);
            if (!title || title.length < 2) {
              title = getElementTitle(a);
            }
            if (!title || title.length < 2) title = `推荐视频_${videoId}`;
            addVideo(videoUrl, title);
          }
        });

        // 2. 扫描所有可能带有数字 ID 或 modal_id / vid 的其他标签元素
        const allElements = document.querySelectorAll('div, li, [data-id], [data-video-id], [data-e2e]');
        allElements.forEach(el => {
          let videoId = "";
          for (let i = 0; i < el.attributes.length; i++) {
            const attr = el.attributes[i];
            const val = attr.value;
            if (!val) continue;

            const vidMatch = val.match(/vid=(\d+)/);
            const modalMatch = val.match(/modal_id=(\d+)/);
            const videoMatch = val.match(/(?:video|note)\/(\d+)/);
            const digitMatch = val.match(/\b(\d{18,22})\b/);

            if (vidMatch) { videoId = vidMatch[1]; break; }
            else if (modalMatch) { videoId = modalMatch[1]; break; }
            else if (videoMatch) { videoId = videoMatch[1]; break; }
            else if (digitMatch) { videoId = digitMatch[1]; break; }
          }

          if (videoId) {
            const videoUrl = `https://www.douyin.com/video/${videoId}`;
            const parentContext = el.parentElement || el;
            const cardWrapper = parentContext.closest('[class*="item" i], [class*="card" i], [class*="video" i], li') || parentContext;
            let title = getElementTitle(cardWrapper);
            if (!title || title.length < 2) {
              title = getElementTitle(el);
            }
            if (!title || title.length < 2) title = `推荐视频_${videoId}`;
            addVideo(videoUrl, title);
          }
        });

        const finalVideos = Array.from(videoMap.entries()).map(([url, title]) => ({ url, title }));
        sendResponse({ videos: finalVideos, pageTitle: pageTitle });
      };
      
      executeDouyin();
      return true;
    }

    // ==========================================
    // 1.2. TikTok 特化全闭环通道
    // ==========================================
    if (currentHost.includes("tiktok.com")) {
      const isLive = currentUrl.includes("/live") ||
                     !!document.querySelector('[data-e2e="live-room"]') || 
                     !!document.querySelector('[class*="LiveContainer"]');
                     
      if (isLive) {
        sendResponse({ error: "当前内容为直播流，系统不支持直播实时下载！" });
        return true;
      }

      const executeTikTok = () => {
        let pageTitle = "";
        try {
          const selectors = [
            '[data-e2e="browse-video-desc"]',
            '[data-e2e="user-post-item-desc"]',
            'h1[data-e2e="video-title"]',
            '[class*="DivVideoInfoContainer"] [class*="SpanText"]',
            '[class*="DivVideoContainer"] [data-e2e="video-desc"]',
            'h1'
          ];
          
          for (const selector of selectors) {
            const nodes = document.querySelectorAll(selector);
            for (const node of nodes) {
              if (node.closest('[class*="sidebar"]') || node.closest('[class*="recommend"]') || node.closest('[class*="comment"]')) {
                continue;
              }
              let text = (node.innerText || node.textContent || "").trim();
              text = text.replace(/#\S+/g, "").trim();
              if (text && text.length > 2) {
                pageTitle = text;
                break;
              }
            }
            if (pageTitle) break;
          }
        } catch (e) {}

        if (!pageTitle || pageTitle.length < 3) {
          let fallback = document.title || "";
          fallback = fallback.replace(/\s+-\s+TikTok.*/i, "")
                             .replace(/ \| TikTok.*/i, "")
                             .replace(/_TikTok.*/i, "")
                             .replace(/Watch .* on TikTok/i, "")
                             .trim();
          if (fallback && fallback.length > 2 && !/TikTok/i.test(fallback)) {
            pageTitle = fallback;
          }
        }
        
        pageTitle = pageTitle.replace(/[\\/*?:"<>|\n\r]/g, "").substring(0, 80).trim();
        if (!pageTitle) pageTitle = "TikTok视频";

        const isCurrentUrlVideo = currentUrl.includes('/video/') || currentUrl.includes('modal_id=') || currentUrl.includes('/v/');
        if (isCurrentUrlVideo) {
          let cleanCurrentUrl = currentUrl;
          const modalMatch = currentUrl.match(/modal_id=(\d+)/);
          const videoMatch = currentUrl.match(/\/video\/(\d+)/);
          const userMatch = currentUrl.match(/(@[a-zA-Z0-9_\.]+)/);
          const userStr = userMatch ? userMatch[1] : "@user";

          if (modalMatch && modalMatch[1]) {
            cleanCurrentUrl = `https://www.tiktok.com/${userStr}/video/${modalMatch[1]}`;
          } else if (videoMatch && videoMatch[1]) {
            cleanCurrentUrl = `https://www.tiktok.com/${userStr}/video/${videoMatch[1]}`;
          }
          addVideo(cleanCurrentUrl, pageTitle, true);
        }

        // 1. 全扫 a 标签匹配 /video/ 或 modal_id=
        const aTags = document.querySelectorAll('a');
        aTags.forEach(a => {
          let url = a.href || a.getAttribute('href') || "";
          if (url.includes('/video/') || url.includes('/photo/') || url.includes('modal_id=')) {
            const videoMatch = url.match(/(?:video|photo|v)\/(\d{18,22})/) || url.match(/modal_id=(\d{18,22})/);
            const userMatch = url.match(/(@[a-zA-Z0-9_\.]+)/);
            if (videoMatch) {
              const videoId = videoMatch[1];
              const userStr = userMatch ? userMatch[1] : "@user";
              const videoUrl = `https://www.tiktok.com/${userStr}/video/${videoId}`;
              const parentContext = a.parentElement || a;
              const cardWrapper = parentContext.closest('[class*="DivItemContainer" i], [class*="card" i], [data-e2e*="item" i], li') || parentContext;
              
              let title = "";
              const descEl = cardWrapper.querySelector('[data-e2e*="desc"], [class*="video-desc" i], [class*="VideoDesc" i], [class*="SpanText" i], h1, h2, h3, p');
              if (descEl) title = getElementTitle(descEl);
              if (!title || title.length < 2 || /^[\s♡♥❤likes]*\d+(\.\d+)?[KMBkmb万次]?$/i.test(title)) {
                title = getElementTitle(cardWrapper);
              }
              if (!title || title.length < 2 || /^[\s♡♥❤likes]*\d+(\.\d+)?[KMBkmb万次]?$/i.test(title)) {
                title = `TikTok_${userStr}_${videoId}`;
              }
              addVideo(videoUrl, title);
            }
          }
        });

        // 2. 核心突破：寻找 Feed 流中当前视口中活性的播放视频容器，提取 18-22 位视频 ID 指纹
        const videoEls = Array.from(document.querySelectorAll('video'));
        let bestVideoContainer = null;
        let maxScore = -1;

        for (const video of videoEls) {
          let score = 0;
          const rect = video.getBoundingClientRect();
          const area = rect.width * rect.height;
          if (area > 0 && rect.top < window.innerHeight && rect.bottom > 0) {
            score += area;
          }
          if (!video.paused) score += 100000;

          if (score > maxScore) {
            maxScore = score;
            let p = video.parentElement;
            for (let i = 0; i < 10 && p; i++) {
              const cls = (p.className || "").toString();
              const attrStr = Array.from(p.attributes || []).map(a => a.name + "=" + a.value).join(" ");
              if (cls.includes("ItemContainer") || cls.includes("VideoContainer") || attrStr.includes("recommend") || p.hasAttribute("data-e2e")) {
                bestVideoContainer = p;
                break;
              }
              p = p.parentElement;
            }
            if (!bestVideoContainer) bestVideoContainer = video.parentElement;
          }
        }

        if (bestVideoContainer) {
          let userHandle = "";
          let videoId = "";

          // A. 深入容器内的所有 <a> 标签
          const containerLinks = bestVideoContainer.querySelectorAll('a');
          containerLinks.forEach(a => {
            const href = a.href || a.getAttribute('href') || "";
            const userMatch = href.match(/@([a-zA-Z0-9_\.]+)/);
            if (userMatch && !userHandle) userHandle = userMatch[1];

            const vMatch = href.match(/(?:video|photo|v)\/(\d{18,22})/) || href.match(/modal_id=(\d{18,22})/);
            if (vMatch && !videoId) videoId = vMatch[1];
          });

          // B. 若无 a 标签包含 videoId，全面捕获容器节点的 outerHTML 及 DOM 属性中的长数字 ID
          if (!videoId) {
            const htmlText = bestVideoContainer.outerHTML || "";
            const digitMatch = htmlText.match(/\b(\d{18,22})\b/);
            if (digitMatch) videoId = digitMatch[1];
          }

          // C. 提取用户 Handle 备用
          if (!userHandle) {
            const textContent = bestVideoContainer.innerText || "";
            const userMatch = textContent.match(/@([a-zA-Z0-9_\.]+)/);
            if (userMatch) userHandle = userMatch[1];
          }

          if (!userHandle) userHandle = "user";

          if (videoId) {
            const activeVideoUrl = `https://www.tiktok.com/@${userHandle}/video/${videoId}`;
            let t = getElementTitle(bestVideoContainer);
            if (!t || t.length < 2) t = pageTitle;
            addVideo(activeVideoUrl, t, true);
          }
        }

        const finalVideos = Array.from(videoMap.entries()).map(([url, title]) => ({ url, title }));
        sendResponse({ videos: finalVideos, pageTitle: pageTitle });
      };
      
      executeTikTok();
      return true;
    }

    // ==========================================
    // 1.5. 快手特化通道
    // ==========================================
    if (currentHost.includes("kuaishou.com")) {
      let retryCount = 0;
      const executeKuaishou = () => {
        let pageTitle = document.title;
        pageTitle = pageTitle.replace(/\s+-\s+快手.*/i, "")
                             .replace(/ - 快手.*/i, "")
                             .replace(/_快手.*/i, "")
                             .trim();
        pageTitle = pageTitle.replace(/[\\/*?:"<>|\n\r]/g, "").substring(0, 50).trim();
        if (!pageTitle) pageTitle = "快手视频";

        const videoEls = Array.from(document.querySelectorAll('video'));
        document.querySelectorAll('*').forEach(node => {
          if (node.shadowRoot) {
            videoEls.push(...Array.from(node.shadowRoot.querySelectorAll('video')));
          }
        });

        // 智能甄别主/活动播放器，避免把卡片缩略图小播放器错认为主视频
        let bestVideo = null;
        let maxScore = -1;
        let directUrl = "";
        let activePhotoId = "";

        for (const video of videoEls) {
          let src = video.src || video.getAttribute('src') || video.currentSrc || "";
          
          let score = 0;
          const rect = video.getBoundingClientRect();
          const area = rect.width * rect.height;
          if (area > 0) score += area;
          if (!video.paused) score += 100000;
          
          let parent = video.parentElement;
          let isPlayerParent = false;
          for (let i = 0; i < 7 && parent; i++) {
            const classStr = (parent.className || "").toString().toLowerCase();
            if (classStr.includes('player') || classStr.includes('modal') || classStr.includes('detail') || classStr.includes('active') || classStr.includes('popup') || classStr.includes('slide')) {
              isPlayerParent = true;
              break;
            }
            parent = parent.parentElement;
          }
          if (isPlayerParent) score += 500000;
          
          if (score > maxScore) {
            maxScore = score;
            bestVideo = video;
          }
        }

        if (bestVideo) {
          let src = bestVideo.src || bestVideo.getAttribute('src') || bestVideo.currentSrc || "";
          if (src && src.startsWith('http')) {
            directUrl = src;
          }

          let modalTitle = "";
          let parent = bestVideo.parentElement;
          for (let i = 0; i < 10 && parent; i++) {
            const classStr = (parent.className || "").toString().toLowerCase();
            if (classStr.includes('modal') || classStr.includes('player') || classStr.includes('play-container') || classStr.includes('popup') || classStr.includes('detail') || classStr.includes('slide')) {
              // 优先从弹窗内专门的视频文案/描述节点提取完整标题
              const descEl = parent.querySelector('[class*="video-info"] [class*="desc"], [class*="video-info"] [class*="title"], [class*="photo-info"] [class*="desc"], [class*="caption"], [class*="video-desc"], [class*="work-desc"], [class*="description"]');
              if (descEl) {
                const t = getElementTitle(descEl);
                if (t && t.length >= 3 && !/fill-rule|currentColor/i.test(t)) {
                  modalTitle = t;
                }
              }
              if (!modalTitle) {
                modalTitle = getElementTitle(parent);
              }
            }

            // 在当前活动的播放器弹窗节点属性中提取 photoId
            let attrText = "";
            if (parent.attributes) {
              for (let a = 0; a < parent.attributes.length; a++) {
                attrText += " " + parent.attributes[a].name + "=" + parent.attributes[a].value;
              }
            }
            const matchPid = attrText.match(/(?:short-video\/|photo\/|video\/|detail\/|photoId=|photo_|workId=|\/fw\/photo\/)([a-zA-Z0-9_-]{6,32})/i);
            if (matchPid && matchPid[1] && matchPid[1] !== 'SEARCH' && matchPid[1] !== 'undefined' && matchPid[1] !== 'null') {
              activePhotoId = matchPid[1];
            }

            parent = parent.parentElement;
          }

          if (modalTitle && modalTitle.length >= 3 && !/^\d+$/.test(modalTitle) && !/fill-rule|currentColor/i.test(modalTitle)) {
            pageTitle = modalTitle;
          }
        }

        // 检查 URL 或者是活动弹窗中搜寻到的作品 ID
        if (!activePhotoId) {
          const urlMatch = currentUrl.match(/(?:short-video\/|photo\/|video\/|detail\/|photoId=)([a-zA-Z0-9_-]{6,32})/i);
          if (urlMatch && urlMatch[1] && urlMatch[1] !== 'SEARCH') {
            activePhotoId = urlMatch[1];
          }
        }

        if (activePhotoId) {
          const photoUrl = `https://www.kuaishou.com/short-video/${activePhotoId}`;
          addVideo(photoUrl, pageTitle, true);
        } else if (directUrl) {
          addVideo(directUrl, pageTitle, true);
        } else if (currentUrl.includes('/short-video/') || currentUrl.includes('/detail/') || currentUrl.includes('/photo/')) {
          addVideo(currentUrl, pageTitle, true);
        }

        // 提取作者 ID（防止误把作者 ID 当作作品 ID）
        const authorIdMatch = currentUrl.match(/\/profile\/([a-zA-Z0-9_-]+)/);
        const authorId = authorIdMatch ? authorIdMatch[1] : "";

        // 1. 特化突破：全面萃取快手个人主页卡片缩略图 (img src) 中的 photoId 指纹
        const imgEls = document.querySelectorAll('img');
        imgEls.forEach(img => {
          const src = img.src || img.getAttribute('src') || "";
          if (src.includes('yximgs') || src.includes('kskwai') || src.includes('kuaishou') || src.includes('photo')) {
            const m = src.match(/(?:photo\/|video\/|short-video\/|\/|\=)([3a-zA-Z0-9_-]{8,32})(?:_|\.|\?|$)/i);
            if (m && m[1]) {
              let pid = m[1].replace(/_(?:b|h265|cover|small|hd|webp)$/i, "");
              if (pid && pid !== authorId && pid.length >= 6 && pid !== 'undefined' && pid !== 'null' && pid !== 'SEARCH') {
                const videoUrl = `https://www.kuaishou.com/short-video/${pid}`;
                const cardWrapper = img.closest('[class*="card" i], [class*="item" i], [class*="work" i], [class*="photo" i], li, a') || img.parentElement;
                let title = getElementTitle(cardWrapper);
                if (!title || title.length < 2) title = getElementTitle(img.parentElement);
                if (!title || title.length < 2) title = `快手作品_${pid}`;
                addVideo(videoUrl, title);
              }
            }
          }
        });

        // 2. 强力扫描快手主页/列表页上所有作品卡片 a 标签与视频卡片容器
        const kuaishouLinks = document.querySelectorAll('a[href*="/short-video/"], a[href*="/photo/"], a[href*="/detail/"], a[href*="/video/"], a[href*="photoId"], [data-photo-id], [class*="work-card" i], [class*="photo-card" i], [class*="video-card" i]');
        kuaishouLinks.forEach(item => {
          let href = item.href || item.getAttribute('href') || item.getAttribute('data-href') || item.getAttribute('data-photo-id') || "";
          if (!href && item.attributes) {
            for (let i = 0; i < item.attributes.length; i++) {
              href += " " + item.attributes[i].name + "=" + item.attributes[i].value;
            }
          }

          const pidMatches = href.matchAll(/(?:short-video\/|photo\/|video\/|detail\/|photoId=|photo_|workId=|\/fw\/photo\/)([a-zA-Z0-9_-]{6,32})/gi);
          for (const m of pidMatches) {
            const pid = m[1];
            if (pid && pid !== authorId && pid !== 'undefined' && pid !== 'null' && pid !== 'SEARCH') {
              const videoUrl = `https://www.kuaishou.com/short-video/${pid}`;
              const cardWrapper = item.closest('[class*="work-card" i], [class*="photo-card" i], [class*="video-item" i], [class*="item" i], li') || item.parentElement || item;
              let title = getElementTitle(cardWrapper);
              if (!title || title.length < 2) title = getElementTitle(item);
              if (!title || title.length < 2) title = `快手作品_${pid}`;
              addVideo(videoUrl, title);
            }
          }
        });

        // 3. 备用深度全 DOM 扫描（兼容所有卡片、容器及 Shadow DOM 内部属性）
        const candElements = document.querySelectorAll('*');
        candElements.forEach(el => {
          let attrText = "";
          if (el.href) attrText += " " + el.href;
          if (el.src) attrText += " " + el.src;
          if (el.attributes) {
            for (let i = 0; i < el.attributes.length; i++) {
              attrText += " " + el.attributes[i].name + "=" + el.attributes[i].value;
            }
          }

          const matches = attrText.matchAll(/(?:short-video\/|photo\/|video\/|detail\/|photoId=|photo_|workId=|\/fw\/photo\/)([a-zA-Z0-9_-]{6,32})/gi);
          for (const m of matches) {
            const pid = m[1];
            if (!pid || pid === authorId || pid === 'undefined' || pid === 'null' || pid === 'SEARCH') continue;
            
            const videoUrl = `https://www.kuaishou.com/short-video/${pid}`;
            let title = getElementTitle(el);
            if (!title || title.length < 2 || /^\d+$/.test(title) || /^\d{1,2}:\d{2}/.test(title)) {
              let parent = el.parentElement;
              for (let i = 0; i < 5 && parent; i++) {
                title = getElementTitle(parent);
                if (title && title.length >= 2 && !/^\d+$/.test(title) && !/^\d{1,2}:\d{2}/.test(title)) break;
                parent = parent.parentElement;
              }
            }
            addVideo(videoUrl, title);
          }
        });

        const finalVideos = Array.from(videoMap.entries()).map(([url, title]) => ({ url, title }));
        sendResponse({ videos: finalVideos, pageTitle: pageTitle });
      };

      executeKuaishou();
      return true;
    }

    // ==========================================
    // 1.6. Twitter / X 特化全闭环通道
    // ==========================================
    if (currentHost.includes("twitter.com") || currentHost.includes("x.com")) {
      const executeTwitter = () => {
        let pageTitle = document.title || "";
        pageTitle = pageTitle.replace(/\s+[\/|]\s*X$/i, "")
                             .replace(/\s+[\/|]\s*Twitter$/i, "")
                             .replace(/_Twitter.*/i, "")
                             .trim();
        pageTitle = pageTitle.replace(/[\\/*?:"<>|\n\r]/g, "").substring(0, 80).trim();

        // 1. 甄别视口中包含正在播放/最靠前的活体 <video> 标签
        const videoEls = Array.from(document.querySelectorAll('video'));
        let bestVideo = null;
        let maxScore = -1;
        let bestTweetContainer = null;

        for (const video of videoEls) {
          let score = 0;
          const rect = video.getBoundingClientRect();
          const area = rect.width * rect.height;
          if (area > 0 && rect.top < window.innerHeight && rect.bottom > 0) {
            score += area;
          }
          if (!video.paused) score += 100000;

          if (score > maxScore) {
            maxScore = score;
            bestVideo = video;
            bestTweetContainer = video.closest('article[data-testid="tweet"], [data-testid="cellInnerContainer"], article') || video.parentElement;
          }
        }

        const parseTweetContainer = (container) => {
          if (!container) return null;
          let tweetUrl = "";
          let username = "user";
          let statusId = "";

          const statusLinks = container.querySelectorAll('a[href*="/status/"]');
          for (const a of statusLinks) {
            const href = a.href || a.getAttribute('href') || "";
            const m = href.match(/(?:twitter\.com|x\.com)?\/([a-zA-Z0-9_]+)\/status\/(\d+)/i);
            if (m && m[1] && m[2]) {
              username = m[1];
              statusId = m[2];
              tweetUrl = `https://x.com/${username}/status/${statusId}`;
              break;
            }
          }

          if (!tweetUrl) return null;

          let title = "";
          const textEl = container.querySelector('[data-testid="tweetText"], [class*="tweetText"]');
          if (textEl) {
            title = (textEl.innerText || textEl.textContent || "").trim();
          }
          if (!title || title.length < 3 || /^\d{1,2}[hdmy]$/i.test(title)) {
            let fullText = (container.innerText || container.textContent || "").trim();
            fullText = fullText.replace(/[\n\r]+/g, " ")
                               .replace(/@\w+/g, "")
                               .replace(/\b\d{1,2}[hdmy]\b/gi, "")
                               .replace(/\b\d+k\b/gi, "")
                               .trim();
            if (fullText && fullText.length > 5) {
              title = fullText;
            }
          }

          title = cleanText(title);
          title = title.replace(/#\S+/g, "").trim();
          if (!title || title.length < 3 || /^\d+[hdmy]$/i.test(title) || /^\d+$/.test(title)) {
            title = `Twitter_${username}_${statusId}`;
          }

          title = title.replace(/[\\/*?:"<>|\n\r]/g, "").substring(0, 80).trim();
          return { url: tweetUrl, title: title };
        };

        if (bestTweetContainer) {
          const res = parseTweetContainer(bestTweetContainer);
          if (res) {
            addVideo(res.url, res.title, true);
          }
        }

        // 2. 兜底：若处于单个推文详情页 (/username/status/123456)
        if (currentUrl.includes('/status/')) {
          const m = currentUrl.match(/(?:twitter\.com|x\.com)?\/([a-zA-Z0-9_]+)\/status\/(\d+)/i);
          if (m && m[1] && m[2]) {
            const cleanSingleUrl = `https://x.com/${m[1]}/status/${m[2]}`;
            let singleTitle = pageTitle;
            if (!singleTitle || singleTitle.length < 3 || /Home/i.test(singleTitle)) {
              singleTitle = `Twitter_${m[1]}_${m[2]}`;
            }
            addVideo(cleanSingleUrl, singleTitle, true);
          }
        }

        const finalVideos = Array.from(videoMap.entries()).map(([url, title]) => ({ url, title }));
        sendResponse({ videos: finalVideos, pageTitle: pageTitle });
      };

      executeTwitter();
      return true;
    }

    // ==========================================
    // 1.7. Facebook 特化全闭环通道
    // ==========================================
    if (currentHost.includes("facebook.com") || currentHost.includes("fb.watch")) {
      const executeFacebook = () => {
        let pageTitle = document.title || "";
        pageTitle = pageTitle.replace(/^\(\d+\+?\)\s*/, "")
                             .replace(/\s+[\/|-]\s*Facebook$/i, "")
                             .replace(/^Facebook$/i, "")
                             .trim();
        pageTitle = pageTitle.replace(/[\\/*?:"<>|\n\r]/g, "").substring(0, 80).trim();

        // 1. 优先捕获视口中活性的播放器 <video> 标签及其对应的 Reel/Video 容器
        const videoEls = Array.from(document.querySelectorAll('video'));
        let bestVideo = null;
        let maxScore = -1;
        let bestContainer = null;

        for (const video of videoEls) {
          let score = 0;
          const rect = video.getBoundingClientRect();
          const area = rect.width * rect.height;
          if (area > 0 && rect.top < window.innerHeight && rect.bottom > 0) {
            score += area;
          }
          if (!video.paused) score += 100000;

          if (score > maxScore) {
            maxScore = score;
            bestVideo = video;
            bestContainer = video.closest('[role="main"], [role="article"], [class*="reel" i], [class*="video" i], [data-pagelet]') || video.parentElement;
          }
        }

        const parseFacebookUrlAndTitle = (container) => {
          let targetUrl = "";
          let videoId = "";

          const currentUrlMatch = currentUrl.match(/(?:reel\/|watch\/\?v=|videos\/|share\/r\/|share\/v\/)(\d{8,30})/i);
          if (currentUrlMatch && currentUrlMatch[1]) {
            videoId = currentUrlMatch[1];
            if (currentUrl.includes('/reel/') || currentUrl.includes('/share/r/')) {
              targetUrl = `https://www.facebook.com/reel/${videoId}`;
            } else {
              targetUrl = `https://www.facebook.com/watch/?v=${videoId}`;
            }
          }

          if (!targetUrl && container) {
            const fbLinks = container.querySelectorAll('a[href*="/reel/"], a[href*="/watch/"], a[href*="/videos/"], a[href*="/share/r/"]');
            for (const a of fbLinks) {
              const href = a.href || a.getAttribute('href') || "";
              const m = href.match(/(?:reel\/|watch\/\?v=|videos\/|share\/r\/|share\/v\/)(\d{8,30})/i);
              if (m && m[1]) {
                videoId = m[1];
                targetUrl = href.includes('/reel/') ? `https://www.facebook.com/reel/${videoId}` : `https://www.facebook.com/watch/?v=${videoId}`;
                break;
              }
            }
          }

          if (!targetUrl) {
            if (currentUrl.includes('facebook.com')) {
              targetUrl = currentUrl.split('?')[0];
            } else {
              return null;
            }
          }

          let title = "";
          if (container) {
            const descEl = container.querySelector('[dir="auto"], [data-ad-preview="message"], [class*="description" i], [class*="caption" i], h1, h2, h3');
            if (descEl) {
              title = getElementTitle(descEl);
            }
            if (!title || title.length < 3 || /^\d+[\s\S]*$/.test(title) || /^\d{1,2}[天日hmdyw年]$/.test(title)) {
              title = getElementTitle(container);
            }
          }

          if (!title || title.length < 3) {
            title = pageTitle;
          }

          title = cleanText(title);
          title = title.replace(/^\(\d+\+?\)\s*/, "").replace(/^Facebook$/i, "").trim();
          
          const isNoise = /^\d{1,2}\s*(分钟|小时|天|周|月|年|mins?|hours?|days?|w|y)\s*(前|ago)?$/i.test(title) ||
                          /^\d{1,2}[天日hmdyw年]$/i.test(title) ||
                          /^\(\d+\+?\)/.test(title) ||
                          /^Facebook$/i.test(title) ||
                          /^\d+$/.test(title);

          if (isNoise || !title || title.length < 3) {
            title = videoId ? `Facebook_Video_${videoId}` : "Facebook视频";
          }

          title = title.replace(/[\\/*?:"<>|\n\r]/g, "").substring(0, 80).trim();
          return { url: targetUrl, title: title };
        };

        const res = parseFacebookUrlAndTitle(bestContainer);
        if (res) {
          addVideo(res.url, res.title, true);
        }

        const finalVideos = Array.from(videoMap.entries()).map(([url, title]) => ({ url, title }));
        sendResponse({ videos: finalVideos, pageTitle: pageTitle });
      };

      executeFacebook();
      return true;
    }

    // ==========================================
    // 1.8. Instagram 特化全闭环通道
    // ==========================================
    if (currentHost.includes("instagram.com")) {
      const executeInstagram = () => {
        // 1. 从 `<head>` 标签和 document.title 中预解析 Meta 级别的作者与文案
        let metaAuthor = "";
        let metaCaption = "";

        const ogTitle = document.querySelector('meta[property="og:title"]')?.getAttribute('content') || "";
        const ogDesc = document.querySelector('meta[property="og:description"]')?.getAttribute('content') || 
                       document.querySelector('meta[name="description"]')?.getAttribute('content') || "";
        const docTitle = document.title || "";

        const rawMetaTexts = [ogTitle, ogDesc, docTitle];
        for (const rawText of rawMetaTexts) {
          if (!rawText) continue;

          // 匹配 Pattern 1: Carol Chafauzer (@carolchafauzer) on Instagram: "#worldcup #worldcup2026"
          const m1 = rawText.match(/(?:([^\n(@]+)(?:\s*\((@[^\n)]+)\))?)\s+on\s+Instagram:\s*["“]?([^"”\n]+)["”]?/i);
          if (m1) {
            if (!metaAuthor) metaAuthor = (m1[2] || m1[1]).replace(/^@/, '').trim();
            if (!metaCaption) metaCaption = m1[3].trim();
          }

          // 匹配 Pattern 2: ... - carolchafauzer on November 15, 2024: "#worldcup..."
          const m2 = rawText.match(/(?:-\s*|by\s+)([a-zA-Z0-9_\.]+)\s*(?:on\s+[^:]+|：|:)\s*["“]?([^"”\n]+)["”]?/i);
          if (m2) {
            if (!metaAuthor) metaAuthor = m2[1].trim();
            if (!metaCaption) metaCaption = m2[2].trim();
          }

          // 匹配 Pattern 3: Carol Chafauzer (@carolchafauzer) • Instagram...
          const m3 = rawText.match(/^([^\n(@]+)(?:\s*\((@[^\n)]+)\))?\s*•\s*Instagram/i);
          if (m3 && !metaAuthor) {
            metaAuthor = (m3[2] || m3[1]).replace(/^@/, '').trim();
          }
        }

        let pageTitle = metaCaption || docTitle;
        pageTitle = pageTitle.replace(/^Instagram(?:\s*•.*)?$/i, "")
                             .replace(/\s*(?:on|•)?\s*Instagram.*$/i, "")
                             .replace(/_Instagram.*/i, "")
                             .trim();
        pageTitle = pageTitle.replace(/[\\/*?:"<>|\n\r]/g, "").substring(0, 80).trim();

        // 2. 优先捕获视口中活性的播放器 <video> 标签及其对应的 Reel/Post 容器
        const videoEls = Array.from(document.querySelectorAll('video'));
        let bestVideo = null;
        let maxScore = -1;
        let bestContainer = null;

        for (const video of videoEls) {
          let score = 0;
          const rect = video.getBoundingClientRect();
          const area = rect.width * rect.height;
          if (area > 0 && rect.top < window.innerHeight && rect.bottom > 0) {
            score += area;
          }
          if (!video.paused) score += 100000;

          if (score > maxScore) {
            maxScore = score;
            bestVideo = video;
            bestContainer = video.closest('article, [role="dialog"], [class*="reel" i], [class*="post" i], section, div[role="main"]') || video.parentElement;
          }
        }

        const parseInstagramUrlAndTitle = (container) => {
          let targetUrl = "";
          let shortcode = "";

          // A. 尝试从当前 URL 解析短码 (/reel/xyz/ 或 /reels/xyz/ 或 /p/xyz/)
          const currentUrlMatch = currentUrl.match(/(?:reel|reels|p|tv|share\/r|share\/p)\/([a-zA-Z0-9_-]+)/i);
          if (currentUrlMatch && currentUrlMatch[1]) {
            shortcode = currentUrlMatch[1];
            targetUrl = `https://www.instagram.com/reel/${shortcode}/`;
          }

          // B. 从容器内 <a> 标签提取短码
          if (!targetUrl && container) {
            const igLinks = container.querySelectorAll('a[href*="/reel/"], a[href*="/p/"], a[href*="/reels/"], a[href*="/tv/"]');
            for (const a of igLinks) {
              const href = a.href || a.getAttribute('href') || "";
              const m = href.match(/(?:reel|reels|p|tv|share\/r|share\/p)\/([a-zA-Z0-9_-]+)/i);
              if (m && m[1]) {
                shortcode = m[1];
                targetUrl = `https://www.instagram.com/reel/${shortcode}/`;
                break;
              }
            }
          }

          if (!targetUrl) {
            if (currentUrl.includes('instagram.com')) {
              targetUrl = currentUrl.split('?')[0];
            } else {
              return null;
            }
          }

          // C. 提炼 DOM 中的作者 Handle
          let authorStr = metaAuthor || "";
          if (!authorStr) {
            const searchScope = container || document;
            const linkEls = searchScope.querySelectorAll('a[href^="/"]');
            const systemRoutes = new Set(['explore', 'reels', 'direct', 'stories', 'p', 'reel', 'tv', 'accounts', 'legal', 'about', 'privacy', 'terms', 'help', 'api', 'login']);
            for (const a of linkEls) {
              const href = a.getAttribute('href') || "";
              const mAuthor = href.match(/^\/([a-zA-Z0-9_\.]+)\/?$/);
              if (mAuthor && mAuthor[1]) {
                const un = mAuthor[1].toLowerCase();
                if (!systemRoutes.has(un)) {
                  authorStr = mAuthor[1];
                  break;
                }
              }
            }
          }

          // D. 提炼 DOM 中的文案描述与 Hashtags 话题
          let title = metaCaption || "";
          if (!title && container) {
            const captionEls = container.querySelectorAll('h1, [class*="_a9zs"], [class*="_a9zr"] span, span[dir="auto"], div[dir="auto"]');
            for (const el of captionEls) {
              const txt = getElementTitle(el);
              if (txt && txt.length > 2) {
                const isNoise = /^(关注|已关注|Follow|Following|Likes?|Comments?|\d+[KMB万]?|\d+天前|\d+小时前|\d+分钟前|Original Audio|原声)$/i.test(txt);
                if (!isNoise && txt.toLowerCase() !== authorStr.toLowerCase()) {
                  title = txt;
                  break;
                }
              }
            }
          }

          // 专门提取 Instagram 页面上的 #话题 (Hashtags)
          const searchScope = container || document;
          const tagSet = new Set();
          const tagLinks = searchScope.querySelectorAll('a[href*="/tags/"], a[href*="/explore/tags/"]');
          for (const a of tagLinks) {
            let tText = (a.textContent || "").trim();
            if (!tText.startsWith('#')) {
              const href = a.getAttribute('href') || "";
              const mTag = href.match(/\/tags\/([^\/]+)/i);
              if (mTag && mTag[1]) tText = `#${decodeURIComponent(mTag[1])}`;
            }
            if (tText && tText.startsWith('#') && tText.length > 1) {
              tagSet.add(tText);
            }
          }

          if (tagSet.size > 0) {
            const tagsStr = Array.from(tagSet).join(" ");
            if (!title) {
              title = tagsStr;
            } else {
              tagSet.forEach(tag => {
                if (!title.toLowerCase().includes(tag.toLowerCase())) {
                  title += ` ${tag}`;
                }
              });
            }
          }

          if (!title || title.length < 3) {
            title = pageTitle;
          }

          title = cleanText(title);
          title = title.replace(/^Instagram(?:\s*•.*)?$/i, "").replace(/\s*(?:on|•)?\s*Instagram.*$/i, "").trim();

          const isNoise = /^\d{1,2}\s*(分钟|小時|天|周|月|年|mins?|hours?|days?|w|y)\s*(前|ago)?$/i.test(title) ||
                          /^\d{1,2}[天日hmdyw年]$/i.test(title) ||
                          /^Instagram$/i.test(title) ||
                          /^\d+$/.test(title);

          if (isNoise) title = "";

          // E. 拼接作者 Handle 与文案/话题
          if (authorStr) {
            const cleanAuthor = `@${authorStr.replace(/^@/, '')}`;
            if (title && !title.includes(authorStr)) {
              title = `${cleanAuthor} ${title}`;
            } else if (!title) {
              title = `${cleanAuthor} Reel ${shortcode || ''}`.trim();
            }
          }

          if (!title || title.length < 3) {
            title = shortcode ? `Instagram_${shortcode}` : "Instagram视频";
          }

          title = title.replace(/[\\/*?:"<>|\n\r]/g, "").substring(0, 80).trim();
          return { url: targetUrl, title: title };
        };

        const res = parseInstagramUrlAndTitle(bestContainer);
        if (res) {
          addVideo(res.url, res.title, true);
        }

        const finalVideos = Array.from(videoMap.entries()).map(([url, title]) => ({ url, title }));
        sendResponse({ videos: finalVideos, pageTitle: pageTitle });
      };

      executeInstagram();
      return true;
    }

    // ==========================================
    // 1.8. 头条特化通道
    // ==========================================
    if (currentHost.includes("toutiao.com")) {
      const executeToutiao = () => {
        let pageTitle = document.title;
        const ogTitle = document.querySelector('meta[property="og:title"]');
        if (ogTitle && ogTitle.getAttribute('content')) {
          pageTitle = ogTitle.getAttribute('content').trim();
        }
        pageTitle = pageTitle.replace(/\s+-\s+今日头条.*/i, "")
                             .replace(/ - 今日头条.*/i, "")
                             .replace(/_今日头条.*/i, "")
                             .trim();
        pageTitle = pageTitle.replace(/[\\/*?:"<>|\n\r]/g, "").substring(0, 50).trim();
        if (!pageTitle) pageTitle = "头条视频";

        // 主播放视频入队 (仅当处于视频详情/播放页时)
        const isCurrentUrlVideo = currentUrl.includes('/video/') || currentUrl.includes('/group/');
        if (isCurrentUrlVideo) {
          addVideo(currentUrl, pageTitle, true);
        }

        // 1. 扫描所有 a 标签
        const allLinks = document.querySelectorAll('a');
        allLinks.forEach(a => {
          let href = a.href || a.getAttribute('href') || a.getAttribute('data-href') || "";
          if (!href) return;
          
          const isToutiaoVideo = href.includes('/video/') || href.includes('/group/');
          if (isToutiaoVideo) {
            let title = getElementTitle(a);
            if (!title || title.length < 2 || /^\d+$/.test(title) || /^\d{1,2}:\d{2}/.test(title)) {
              let parent = a.parentElement;
              for (let i = 0; i < 4 && parent; i++) {
                title = getElementTitle(parent);
                if (title && title.length >= 2 && !/^\d+$/.test(title) && !/^\d{1,2}:\d{2}/.test(title)) break;
                parent = parent.parentElement;
              }
            }
            
            if (title) {
              addVideo(href, title);
            }
          }
        });

        // 2. 扫描所有含有头条视频ID或URL路径的其它标签元素 (针对动态 div 卡片)
        const allElements = document.querySelectorAll('div, li, [data-id], [data-video-id], [class*="card" i], [class*="item" i]');
        allElements.forEach(el => {
          let videoUrl = "";
          let videoId = "";
          
          for (let i = 0; i < el.attributes.length; i++) {
            const attr = el.attributes[i];
            const val = attr.value;
            if (!val) continue;

            const videoMatch = val.match(/(?:video|group)\/(\d{18,21})/);
            const digitMatch = val.match(/\b(\d{18,21})\b/);

            if (videoMatch) {
              videoId = videoMatch[1];
              break;
            } else if (digitMatch) {
              videoId = digitMatch[1];
              break;
            }
          }

          if (videoId) {
            videoUrl = `https://www.toutiao.com/video/${videoId}/`;
          }

          if (videoUrl) {
            let title = getElementTitle(el);
            if (!title || title.length < 2 || /^\d+$/.test(title) || /^\d{1,2}:\d{2}/.test(title)) {
              let parent = el.parentElement;
              for (let i = 0; i < 4 && parent; i++) {
                title = getElementTitle(parent);
                if (title && title.length >= 2 && !/^\d+$/.test(title) && !/^\d{1,2}:\d{2}/.test(title)) break;
                parent = parent.parentElement;
              }
            }
            
            if (!title || title.length < 2) {
              title = `推荐视频_${videoId}`;
            }
            
            addVideo(videoUrl, title);
          }
        });

        const finalVideos = Array.from(videoMap.entries()).map(([url, title]) => ({ url, title }));
        sendResponse({ videos: finalVideos, pageTitle: pageTitle });
      };

      setTimeout(executeToutiao, 250);
      return true;
    }

    // ==========================================
    // 1.9. Twitch 特化通道
    // ==========================================
    if (currentHost.includes("twitch.tv") || currentHost.includes("clips.twitch.tv")) {
      const executeTwitch = () => {
        let pageTitle = document.title || "";
        pageTitle = pageTitle.replace(/\s*-\s*Twitch$/i, "")
                             .replace(/^Twitch(?:\s*•.*)?$/i, "")
                             .trim();

        // 1. 预解析 `<meta>` 标签中的 og:title / og:description
        const ogTitle = document.querySelector('meta[property="og:title"]')?.getAttribute('content') || "";

        // 2. 从 URL 提取频道 Handle
        let channelHandle = "";
        const pathMatch = window.location.pathname.match(/^\/([a-zA-Z0-9_]{3,25})\/?$/i);
        const systemRoutes = new Set(['directory', 'videos', 'downloads', 'wallet', 'settings', 'subscriptions', 'friends', 'messages', 'drops', 'p', 'popout', 'search', 'team', 'jobs', 'legal', 'turbo']);
        if (pathMatch && pathMatch[1] && !systemRoutes.has(pathMatch[1].toLowerCase())) {
          channelHandle = pathMatch[1];
        }

        // 3. 从 DOM 捕获频道/主播 display name
        let channelName = "";
        const channelEls = document.querySelectorAll('[data-a-target="user-channel-header-item"], a[data-a-target="channel-link"], [data-a-target="stream-broadcaster-name"], h1.tw-title, header h1');
        for (const el of channelEls) {
          const txt = (el.textContent || "").trim();
          if (txt && txt.length < 40 && !/^(主頁|影片|社群|關於|订阅|訂閱|关注|追蹤|Home|Videos|About|Schedule)$/i.test(txt)) {
            channelName = txt;
            break;
          }
        }
        if (!channelName && channelHandle) channelName = channelHandle;

        // 4. 从 DOM 捕获直播间 / VOD / Clip 标题
        let streamTitle = "";
        const titleEls = document.querySelectorAll('[data-a-target="stream-title"], [data-a-target="clip-title"], h2[data-a-target="stream-title"], h2.tw-title, h1.tw-title');
        for (const el of titleEls) {
          const txt = getElementTitle(el);
          if (txt && txt.length > 2 && txt !== channelName && txt.toLowerCase() !== "twitch") {
            streamTitle = txt;
            break;
          }
        }

        if (!streamTitle && ogTitle && !ogTitle.toLowerCase().includes("twitch")) {
          streamTitle = ogTitle;
        }

        // 5. 捕获游戏 / 分类名称
        let gameName = "";
        const gameEl = document.querySelector('[data-a-target="stream-game-link"], a[href*="/directory/category/"]');
        if (gameEl) {
          const gTxt = (gameEl.textContent || "").trim();
          if (gTxt && gTxt.length < 30) gameName = gTxt;
        }

        // 6. 拼接最终标题
        let finalTitle = streamTitle || pageTitle;
        finalTitle = finalTitle.replace(/\s*-\s*Twitch$/i, "").trim();

        const authorPrefix = channelName ? `@${channelName.replace(/^@/, '')}` : (channelHandle ? `@${channelHandle}` : "");

        if (authorPrefix) {
          if (finalTitle && !finalTitle.includes(channelName)) {
            finalTitle = `${authorPrefix} ${finalTitle}`;
          } else if (!finalTitle) {
            finalTitle = gameName ? `${authorPrefix} (${gameName})` : `${authorPrefix} Twitch Live`;
          }
        }

        if (!finalTitle || finalTitle.length < 2 || /^Twitch$/i.test(finalTitle)) {
          finalTitle = channelHandle ? `Twitch_${channelHandle}` : "Twitch视频";
        }

        finalTitle = cleanText(finalTitle);
        finalTitle = finalTitle.replace(/[\\/*?:"<>|\n\r]/g, "").substring(0, 80).trim();

        // 捕获页面当前正在播放的视频/直播主流
        const hasVideo = document.querySelector('video') !== null || (currentUrl.includes('twitch.tv') && channelHandle);
        if (hasVideo) {
          addVideo(currentUrl, finalTitle, true);
        }

        // 7. 全网/全页 Twitch 直播间、VOD视频、Clip剪辑卡片批量提取与精准命名
        const cardContainers = document.querySelectorAll('div[data-a-target*="card"], article, [data-a-target="shelf-card-layout"], [class*="tw-tower" i] > div, [class*="stream-thumbnail" i]');
        
        cardContainers.forEach(card => {
          // A. 抓取卡片的超链接 (URL)
          let targetLink = card.querySelector('a[data-a-target="preview-card-title-link"], a[href*="/videos/"], a[href*="/clip/"], a[href*="/clips/"]');
          if (!targetLink) {
            targetLink = card.querySelector('a[href^="/"]');
          }
          if (!targetLink) return;

          let href = targetLink.getAttribute('href') || targetLink.href || "";
          if (!href || href.startsWith('javascript:')) return;
          if (href.startsWith('/')) href = 'https://www.twitch.tv' + href;

          // 过滤系统路由，保留真实直播频道、VOD 或 Clip
          const systemPaths = ['/directory', '/videos', '/downloads', '/wallet', '/settings', '/subscriptions', '/friends', '/messages', '/drops', '/p/', '/popout', '/search', '/team', '/jobs', '/legal', '/turbo'];
          try {
            const parsedUrl = new URL(href, 'https://www.twitch.tv');
            const pName = parsedUrl.pathname.toLowerCase();
            if (systemPaths.some(sp => pName === sp || (sp !== '/videos' && pName.startsWith(sp + '/')))) {
              if (!pName.includes('/videos/') && !pName.includes('/clip/')) return;
            }
          } catch (e) { return; }

          // B. 抓取卡片内的 Streamer / 博主名字
          let cardAuthor = "";
          const authorEl = card.querySelector('a[data-a-target="preview-card-channel-link"], a[data-a-target="UserLink"], a[class*="channel" i]');
          if (authorEl) {
            const aHref = authorEl.getAttribute('href') || "";
            const m = aHref.match(/^\/([a-zA-Z0-9_]{3,25})\/?$/);
            if (m && m[1]) cardAuthor = m[1];
            if (!cardAuthor) cardAuthor = (authorEl.textContent || "").trim();
          }

          if (!cardAuthor) {
            const mUrl = href.match(/twitch\.tv\/([a-zA-Z0-9_]{3,25})(?:\/|$)/i);
            if (mUrl && mUrl[1] && !systemRoutes.has(mUrl[1].toLowerCase())) {
              cardAuthor = mUrl[1];
            }
          }

          // C. 抓取卡片内的 Title 文案
          let cardTitle = "";
          const titleEl = card.querySelector('a[data-a-target="preview-card-title-link"], h3[title], h3, [class*="title" i]');
          if (titleEl) {
            cardTitle = getElementTitle(titleEl);
          }

          // D. 抓取游戏分类名称
          let cardGame = "";
          const gameEl = card.querySelector('a[data-a-target="preview-card-game-link"], a[href*="/directory/category/"]');
          if (gameEl) {
            cardGame = (gameEl.textContent || "").trim();
          }

          // E. 拼接卡片标题
          let fullCardTitle = cardTitle;
          const authorTag = cardAuthor ? `@${cardAuthor.replace(/^@/, '')}` : "";
          if (authorTag) {
            if (fullCardTitle && !fullCardTitle.includes(cardAuthor)) {
              fullCardTitle = `${authorTag} ${fullCardTitle}`;
            } else if (!fullCardTitle) {
              fullCardTitle = cardGame ? `${authorTag} (${cardGame})` : `${authorTag} Twitch Stream`;
            }
          }

          if (fullCardTitle && fullCardTitle.length > 2 && !/^Twitch$/i.test(fullCardTitle)) {
            fullCardTitle = cleanText(fullCardTitle).replace(/[\\/*?:"<>|\n\r]/g, "").substring(0, 80).trim();
            addVideo(href, fullCardTitle);
          }
        });

        const finalVideos = Array.from(videoMap.entries()).map(([url, title]) => ({ url, title }));
        sendResponse({ videos: finalVideos, pageTitle: finalTitle });
      };

      executeTwitch();
      return true;
    }

    // ==========================================
    // 2. 1000+ 通用平台采集通道
    // ==========================================
    const executeGeneric = () => {
      let pageTitle = document.title;
      const ogTitle = document.querySelector('meta[property="og:title"]');
      if (ogTitle && ogTitle.getAttribute('content')) {
        pageTitle = ogTitle.getAttribute('content').trim();
      }
      pageTitle = pageTitle.split('_')[0].split('-')[0].replace(/[\\/*?:"<>|\n\r]/g, "").trim();
      if (!pageTitle) pageTitle = "网络视频";
      pageTitle = pageTitle.substring(0, 50);

      const findNodesEverywhere = (selector) => {
        const elements = Array.from(document.querySelectorAll(selector));
        const allNodes = document.querySelectorAll('*');
        for (const node of allNodes) {
          if (node.shadowRoot) {
            elements.push(...Array.from(node.shadowRoot.querySelectorAll(selector)));
          }
        }
        return elements;
      };

      // 仅当含有真实的 <video> 标签或视频 URL 指征时，才认为该页是正在播放的视频 (排除 TikTok 等独立模块处理的平台)
      const hasVideoTag = document.querySelector('video') !== null;
      const isLikelyVideoUrl = /\b(watch\?v=|shorts\/|video\/|group\/|detail\/|short-video\/|photo\/|play\/)\b/i.test(currentUrl) || 
                               /\.(mp4|m3u8|flv|webm|mp3|m4a)(\?|#|$)/i.test(currentUrl);
      if ((hasVideoTag || isLikelyVideoUrl) && !currentHost.includes('tiktok.com') && !currentHost.includes('twitter.com') && !currentHost.includes('x.com') && !currentHost.includes('facebook.com') && !currentHost.includes('fb.watch') && !currentHost.includes('instagram.com') && !currentHost.includes('twitch.tv')) {
        addVideo(currentUrl, pageTitle);
      }

      const mediaTags = findNodesEverywhere('video, source, iframe, [data-video-src]');
      for (const media of mediaTags) {
        let mediaUrl = media.src || media.getAttribute('src') || media.getAttribute('data-video-src');
        if (!mediaUrl && media.tagName.toLowerCase() === 'video') mediaUrl = media.currentSrc;
        
        if (mediaUrl && mediaUrl.startsWith('http')) {
          if (/\.(mp4|m3u8|mpd|flv|webm|mp3|m4a|wav|aac|ogg)(\?|#|$)/i.test(mediaUrl) || mediaUrl.includes('player')) {
            addVideo(mediaUrl, pageTitle);
          }
        }
      }

      const allLinks = findNodesEverywhere('a, [data-href]');
      for (const a of allLinks) {
        let href = a.href || a.getAttribute('data-href');
        if (!href || href.startsWith('javascript:') || href === currentUrl) continue;
        if (href.startsWith('/')) href = window.location.origin + href;

        const isVideoGeneric = href.includes('/video/') || 
                               href.includes('/watch?v=') || 
                               href.includes('/watch/') || 
                               href.includes('/shorts/') || 
                               href.includes('/p/') ||        
                               href.includes('/status/') ||   
                               /\.(mp4|m3u8|flv|webm|mp3|m4a)(\?|#|$)/i.test(href);

        if (isVideoGeneric) {
          let linkTitle = a.innerText.replace(/\s+/g, " ").trim();
          if (!linkTitle || linkTitle.length < 3) {
            const img = a.querySelector('img');
            if (img && img.alt) linkTitle = img.alt.trim();
          }
          
          if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(linkTitle) || 
              /^\d+(\.\d+)?[万次]?$/.test(linkTitle) || 
              /^\d+$/.test(linkTitle) ||
              linkTitle.length < 2) {
            continue;
          }
          addVideo(href, linkTitle);
        }
      }

      const finalVideos = Array.from(videoMap.entries()).map(([url, title]) => ({ url, title }));
      sendResponse({ videos: finalVideos, pageTitle: pageTitle });
    };

    executeGeneric();
  }
  return true;
});