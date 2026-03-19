// content.js
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === "start_saving") {
    sendResponse({ status: "started" });
    startProcess();
  }
});

function updateStatus(text) {
  chrome.runtime.sendMessage({ action: 'status_update', text });
}

async function fetchAsBase64(url) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ action: 'fetch_resource', url }, (response) => {
      if (response && response.success) {
        resolve(response.dataUrl);
      } else {
        console.warn('Failed to fetch resource as base64:', url);
        resolve(null);
      }
    });
  });
}

async function fetchText(url) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ action: 'fetch_text', url }, (response) => {
      if (response && response.success) {
        resolve(response.text);
      } else {
        console.warn('Failed to fetch text:', url);
        resolve(null);
      }
    });
  });
}

function makeCssUrlsAbsolute(cssText, baseUrl) {
  if (!cssText) return cssText;
  return cssText.replace(/url\((['"]?)(.*?)\1\)/ig, (match, quote, url) => {
    if (url.startsWith('data:') || url.startsWith('http') || url.startsWith('blob:')) return match;
    try {
      const absoluteUrl = new URL(url, baseUrl).href;
      return `url(${quote || ''}${absoluteUrl}${quote || ''})`;
    } catch (e) {
      return match;
    }
  });
}

async function scrollToBottom() {
  return new Promise((resolve) => {
    let totalHeight = 0;
    // 减小每次滚动的距离，从 400 减小到 250，模拟更真实的人类滑动
    const distance = 250; 
    // 增加滚动间隔时间，从 200ms 增加到 400ms，给动画和网络请求留出充足时间
    const timer = setInterval(() => {
      const scrollHeight = document.documentElement.scrollHeight;
      window.scrollBy(0, distance);
      totalHeight += distance;

      // 判断是否已经滚动到底部 (加上当前的视口高度)
      if (totalHeight >= scrollHeight - window.innerHeight) {
        clearInterval(timer);
        updateStatus('已到达底部，等待最后的动画和资源加载完成...');
        // 到达底部后，多等一会（从 1.5秒 增加到 3秒），确保最后触发的请求或动画完全结束
        setTimeout(() => {
          window.scrollTo(0, 0); // 滚回顶部
          resolve();
        }, 3000); 
      }
    }, 400);
  });
}

async function processInlineStyleUrls(styleText, baseUrl) {
  if (!styleText) return styleText;
  const regex = /url\((['"]?)(.*?)\1\)/ig;
  let match;
  let newStyleText = styleText;
  const urlsToReplace = [];

  while ((match = regex.exec(styleText)) !== null) {
    const url = match[2];
    if (!url.startsWith('data:') && !url.startsWith('blob:')) {
       urlsToReplace.push({ match: match[0], url: url, quote: match[1] });
    }
  }

  for (let item of urlsToReplace) {
    try {
      const absoluteUrl = new URL(item.url, baseUrl).href;
      const base64 = await fetchAsBase64(absoluteUrl);
      if (base64) {
         newStyleText = newStyleText.replace(item.match, `url(${item.quote || ''}${base64}${item.quote || ''})`);
      } else {
         newStyleText = newStyleText.replace(item.match, `url(${item.quote || ''}${absoluteUrl}${item.quote || ''})`);
      }
    } catch (e) {}
  }
  return newStyleText;
}

async function startProcess() {
  try {
    updateStatus('正在滚动页面以触发懒加载内容...');
    await scrollToBottom();

    updateStatus('正在克隆页面结构并同步状态...');
    const docClone = document.documentElement.cloneNode(true);

    // 0. 同步输入框状态 (防止 cloneNode 丢失当前填写的值)
    const originalInputs = document.querySelectorAll('input, textarea, select');
    const clonedInputs = docClone.querySelectorAll('input, textarea, select');
    for (let i = 0; i < originalInputs.length; i++) {
      const orig = originalInputs[i];
      const clone = clonedInputs[i];
      if (orig.tagName === 'INPUT') {
        if (orig.type === 'checkbox' || orig.type === 'radio') {
          if (orig.checked) clone.setAttribute('checked', 'checked');
        } else {
          clone.setAttribute('value', orig.value);
        }
      } else if (orig.tagName === 'TEXTAREA') {
        clone.textContent = orig.value;
      } else if (orig.tagName === 'SELECT') {
        clone.value = orig.value;
        const options = clone.querySelectorAll('option');
        options.forEach(opt => {
          if (opt.value === orig.value) opt.setAttribute('selected', 'selected');
        });
      }
    }

    // 0.2 处理动画状态，确保离线页面能够重新触发滚动动画
    // 很多动画库 (AOS, WOW, GSAP 等) 在离线页面中需要被重新触发，而不是固定在“已完成”或“隐藏”状态。
    const allOriginalElements = document.querySelectorAll('*');
    const allClonedElements = docClone.querySelectorAll('*');
    
    // 修复：DOM 节点在 cloneNode 后，如果有 shadow DOM 或特殊节点可能导致数量不完全一致
    // 改为遍历 clonedElements 并在可能的情况下寻找对应的 originalElement，或者只操作 cloneEl
    for (let i = 0; i < allClonedElements.length; i++) {
        const cloneEl = allClonedElements[i];
        if (!cloneEl || !cloneEl.removeAttribute) continue; // 安全检查

        // 移除已触发的动画完成类名，保留基础动画属性 (data-aos, wow)，以便离线页面滚动时重新触发
        // 加入更多常见的滚动动画触发类名
        if (cloneEl.classList && cloneEl.classList.remove) {
            cloneEl.classList.remove('aos-init', 'aos-animate', 'animated', 'lazyload', 'lazyloading', 'is-visible', 'in-view', 'is-inview', 'reveal-visible');
        }

        // 判断该元素是否属于常见的滚动动画元素
        const isAos = cloneEl.hasAttribute('data-aos');
        const isWow = cloneEl.classList && cloneEl.classList.contains('wow');
        const isAnimatedNode = isAos || isWow || cloneEl.hasAttribute('data-wow-delay');

        if (isAnimatedNode) {
            // 如果是动画节点，彻底清除动画执行后残留在 style 中的内联样式
            // 否则，即使移除了 class，内联的 visibility: visible 和 animation-name 也会让它保持静止
            if (cloneEl.style) {
                cloneEl.style.visibility = '';
                cloneEl.style.animationName = '';
                // 清除可能由其他 JS 动画库直接写入的内联变换
                cloneEl.style.opacity = '';
                cloneEl.style.transform = '';
                cloneEl.style.transition = '';
            }
        } else {
            // 如果不是明确的动画节点，我们才尝试破除可能导致离线后永久隐藏的样式
            // 尝试获取对应的原始元素来对比样式 (通过索引对应通常是安全的，因为 cloneNode(true) 会保持树结构)
            const origEl = allOriginalElements[i];
            if (origEl && origEl.tagName === cloneEl.tagName) {
                try {
                    const computedStyle = window.getComputedStyle(origEl);
                    if (computedStyle.opacity === '1' && cloneEl.style.opacity === '0') {
                         cloneEl.style.opacity = '1';
                    }
                    if (computedStyle.visibility === 'visible' && cloneEl.style.visibility === 'hidden') {
                         cloneEl.style.visibility = 'visible';
                    }
                    
                    // 激进处理：如果元素计算后是不透明的，但内联样式有 transform/opacity 导致它消失，我们直接清除这些内联状态
                    if (origEl.style.opacity === '0' || origEl.style.visibility === 'hidden') {
                         cloneEl.style.opacity = '';
                         cloneEl.style.visibility = '';
                         cloneEl.style.transform = '';
                         cloneEl.style.transition = '';
                    }
                } catch (e) {
                    // 忽略跨域 iframe 等无法获取 computedStyle 的情况
                }
            } else {
                 // 如果找不到对应的原节点，至少把那些强制隐藏的内联样式清掉
                 if (cloneEl.style && cloneEl.style.opacity === '0') cloneEl.style.opacity = '1';
                 if (cloneEl.style && cloneEl.style.visibility === 'hidden') cloneEl.style.visibility = 'visible';
            }
        }
    }

    // 0.5 转换 Canvas 为图片 (Canvas 无法直接被克隆内容，离线后会变空白)
    const originalCanvases = document.querySelectorAll('canvas');
    const clonedCanvases = docClone.querySelectorAll('canvas');
    for (let i = 0; i < originalCanvases.length; i++) {
      try {
        const dataUrl = originalCanvases[i].toDataURL('image/png');
        const img = document.createElement('img');
        img.src = dataUrl;
        img.className = clonedCanvases[i].className;
        img.style.cssText = clonedCanvases[i].style.cssText;
        clonedCanvases[i].parentNode.replaceChild(img, clonedCanvases[i]);
      } catch (e) {
        console.warn("无法导出 Canvas:", e);
      }
    }

    // 1. 设置 Base 标签以处理可能残留的相对路径
    const base = document.createElement('base');
    base.href = location.origin + location.pathname;
    const head = docClone.querySelector('head') || docClone.appendChild(document.createElement('head'));
    head.insertBefore(base, head.firstChild);

    // 2. 处理图片 (包括 img 标签和 picture)
    updateStatus('正在处理图片并深度解析SVG...');
    
    // 移除 picture 中的 source，强迫浏览器使用里面的 img 回退（我们将 img 转为 base64，解决 srcset 响应式图片错乱问题）
    docClone.querySelectorAll('picture source').forEach(s => s.remove());

    const originalImages = document.querySelectorAll('img');
    const clonedImages = docClone.querySelectorAll('img');
    let imgCount = 0;
    for (let i = 0; i < originalImages.length; i++) {
      const origImg = originalImages[i];
      const cloneImg = clonedImages[i];

      cloneImg.removeAttribute('srcset');
      cloneImg.removeAttribute('sizes');
      cloneImg.removeAttribute('loading'); // 移除懒加载，确保打开时直接显示
      cloneImg.removeAttribute('crossorigin');

      // 优先获取浏览器实际渲染的 currentSrc，修复懒加载或自适应图片找不到原图的问题
      let src = origImg.currentSrc || origImg.src || origImg.getAttribute('data-src');
      
      if (src && !src.startsWith('data:') && !src.startsWith('blob:')) {
        try {
          const absoluteSrc = new URL(src, location.href).href;
          
          // 如果是外部引入的 SVG (作为 img 的 src)，转为 base64 会导致内部定义的 SMIL 动画和 CSS 动画失效。
          // 最完美的做法是：把它拉下来作为纯文本，然后直接替换掉 <img> 标签，变成内联的 <svg> 标签！
          if (absoluteSrc.toLowerCase().endsWith('.svg')) {
             const svgText = await fetchText(absoluteSrc);
             if (svgText) {
                 // 使用 DOMParser 解析，防止 innerHTML 导致 SVG 的驼峰属性（如 attributeName, repeatCount, animateTransform）被转为小写而使得动画失效
                 const parser = new DOMParser();
                 const doc = parser.parseFromString(svgText.trim(), "image/svg+xml");
                 const svgElement = doc.querySelector('svg');
                 if (svgElement) {
                     // 把原来 img 上的 class 和 style 复制给这个 svg
                     if (cloneImg.className) svgElement.setAttribute('class', cloneImg.className);
                     if (cloneImg.style.cssText) svgElement.style.cssText = cloneImg.style.cssText;
                     // 复制其他关键属性
                     Array.from(cloneImg.attributes).forEach(attr => {
                         if (['src', 'alt', 'class', 'style', 'width', 'height'].indexOf(attr.name) === -1) {
                             svgElement.setAttribute(attr.name, attr.value);
                         }
                     });
                     if (cloneImg.width) svgElement.setAttribute('width', cloneImg.width);
                     if (cloneImg.height) svgElement.setAttribute('height', cloneImg.height);
                     
                     cloneImg.parentNode.replaceChild(svgElement, cloneImg);
                     imgCount++;
                     continue; // 跳过后续 base64 转换
                 }
             }
          }

          // 其他普通图片正常转 base64
          const base64 = await fetchAsBase64(absoluteSrc);
          cloneImg.src = base64 || absoluteSrc;
        } catch(e) {}
      } else if (src) {
        cloneImg.src = src;
      }
      imgCount++;
      if (imgCount % 10 === 0) updateStatus(`已处理 ${imgCount}/${originalImages.length} 张图片/SVG...`);
    }

    // 3. 处理内联样式中的背景图
    updateStatus('正在处理内联背景图片...');
    const elementsWithStyle = docClone.querySelectorAll('[style*="url("]');
    for (let el of elementsWithStyle) {
      const style = el.getAttribute('style');
      const newStyle = await processInlineStyleUrls(style, location.href);
      el.setAttribute('style', newStyle);
    }

    // 4. 处理动态和外部样式表 (核心修复点：解决 Vue/React 等框架由于动态注入 CSSOM 导致的样式全丢问题)
    updateStatus('正在提取CSS规则 (包含动态注入的样式)...');
    
    // 4.1 处理 <style> 标签内被动态修改的 CSSRules
    const originalStyles = document.querySelectorAll('style');
    const clonedStyles = docClone.querySelectorAll('style');
    for (let i = 0; i < originalStyles.length; i++) {
      const origStyle = originalStyles[i];
      const cloneStyle = clonedStyles[i];
      cloneStyle.removeAttribute('nonce'); // 移除 CSP 限制
      if (origStyle.sheet) {
        try {
          const rules = origStyle.sheet.cssRules || origStyle.sheet.rules;
          let cssText = '';
          for (let rule of rules) {
            cssText += rule.cssText + '\n';
          }
          if (cssText) {
             cloneStyle.textContent = makeCssUrlsAbsolute(cssText, location.href);
          }
        } catch (e) {
          // 跨域或安全限制无法读取时保留原样
        }
      }
    }

    // 4.2 处理外部 <link rel="stylesheet">
    const originalLinks = document.querySelectorAll('link[rel="stylesheet"]');
    const clonedLinks = docClone.querySelectorAll('link[rel="stylesheet"]');
    for (let i = 0; i < originalLinks.length; i++) {
      const origLink = originalLinks[i];
      const cloneLink = clonedLinks[i];
      if (origLink.href) {
        try {
          let cssText = '';
          let accessed = false;
          // 尝试直接通过 CSSOM 获取，这样最准确
          if (origLink.sheet) {
            try {
              const rules = origLink.sheet.cssRules || origLink.sheet.rules;
              for (let rule of rules) {
                cssText += rule.cssText + '\n';
              }
              accessed = true;
            } catch (e) {}
          }

          // 如果 CSSOM 被跨域拦截，则通过 Background Fetch 获取源码
          if (!accessed) {
            const absoluteHref = new URL(origLink.href, location.href).href;
            cssText = await fetchText(absoluteHref);
          }

          if (cssText) {
            // 处理 CSS 中的 @import 规则 (很多外部样式表喜欢用 @import 引入其他字体或样式)
            const importRegex = /@import\s+(?:url\()?['"]?(.*?)['"]?\)?;/gi;
            let importMatch;
            let importedCss = '';
            while ((importMatch = importRegex.exec(cssText)) !== null) {
              const importUrl = importMatch[1];
              try {
                const absoluteImportUrl = new URL(importUrl, origLink.href).href;
                const importText = await fetchText(absoluteImportUrl);
                if (importText) {
                  importedCss += makeCssUrlsAbsolute(importText, absoluteImportUrl) + '\n';
                }
              } catch (e) {}
            }
            cssText = cssText.replace(importRegex, ''); // 移除原有的 @import
            cssText = importedCss + cssText; // 将引入的样式合并到顶部

            cssText = makeCssUrlsAbsolute(cssText, origLink.href);
            const styleTag = document.createElement('style');
            styleTag.textContent = cssText;
            if (origLink.media) styleTag.media = origLink.media;
            cloneLink.parentNode.replaceChild(styleTag, cloneLink);
          } else {
            cloneLink.href = new URL(origLink.href, location.href).href; // 失败时退回绝对路径
          }
        } catch(e) {
           cloneLink.href = new URL(origLink.href, location.href).href;
        }
      }
    }

    // 5. 处理 SVG 和 SVG 内嵌图片
    updateStatus('正在处理SVG和矢量动画...');
    const origSvgImages = document.querySelectorAll('image');
    const cloneSvgImages = docClone.querySelectorAll('image');
    for(let i=0; i < origSvgImages.length; i++) {
        const origImg = origSvgImages[i];
        const cloneImg = cloneSvgImages[i];
        const href = origImg.getAttribute('href') || origImg.getAttribute('xlink:href');
        if (href && !href.startsWith('data:')) {
             try {
                 const absoluteSrc = new URL(href, location.href).href;
                 const base64 = await fetchAsBase64(absoluteSrc);
                 const targetUrl = base64 || absoluteSrc;
                 if (cloneImg.hasAttribute('href')) cloneImg.setAttribute('href', targetUrl);
                 if (cloneImg.hasAttribute('xlink:href')) cloneImg.setAttribute('xlink:href', targetUrl);
             } catch(e) {}
        }
    }

    // 5.1 处理外部引用的 SVG (如 <use href="external.svg#icon">)
    const clonedUses = docClone.querySelectorAll('use');
    for (let i = 0; i < clonedUses.length; i++) {
        const useEl = clonedUses[i];
        const href = useEl.getAttribute('href') || useEl.getAttribute('xlink:href');
        // 如果是外部引用，比如 "sprites.svg#icon-user"
        if (href && href.includes('.svg') && !href.startsWith('#') && !href.startsWith('data:')) {
            try {
                 // 分离 url 和 hash
                 const parts = href.split('#');
                 const urlPart = parts[0];
                 const hashPart = parts[1] ? '#' + parts[1] : '';
                 
                 const absoluteSrc = new URL(urlPart, location.href).href;
                 // 将外部 svg 转为 base64，并拼接原来的 hash
                 const base64 = await fetchAsBase64(absoluteSrc);
                 if (base64) {
                     const targetUrl = base64 + hashPart;
                     if (useEl.hasAttribute('href')) useEl.setAttribute('href', targetUrl);
                     if (useEl.hasAttribute('xlink:href')) useEl.setAttribute('xlink:href', targetUrl);
                 }
            } catch(e) {}
        }
    }
    
    // 5.2 处理通过 object 或 embed 引入的交互式 SVG 动画
    const objectsAndEmbeds = docClone.querySelectorAll('object[type="image/svg+xml"], embed[type="image/svg+xml"]');
    for (let el of objectsAndEmbeds) {
        const srcAttr = el.tagName === 'OBJECT' ? 'data' : 'src';
        const src = el.getAttribute(srcAttr);
        if (src && !src.startsWith('data:')) {
            try {
                const absoluteSrc = new URL(src, location.href).href;
                const base64 = await fetchAsBase64(absoluteSrc);
                if (base64) {
                    el.setAttribute(srcAttr, base64);
                }
            } catch(e) {}
        }
    }

    // 6. 处理 JS 脚本 (确保脚本能执行且不被拦截)
    updateStatus('正在处理JS脚本并内联...');
    const originalScripts = document.querySelectorAll('script');
    const clonedScripts = docClone.querySelectorAll('script');
    
    // 注入一个脚本，用于在离线页面加载时触发一些常见的初始化事件，帮助动画脚本启动
    const initScript = document.createElement('script');
    initScript.textContent = `
      // 离线页面加载完毕后，手动触发常用事件，激活懒加载的动画库 (如 AOS, WOW.js, GSAP 等)
      window.addEventListener('load', function() {
        setTimeout(() => {
          window.dispatchEvent(new Event('scroll'));
          window.dispatchEvent(new Event('resize'));
          document.dispatchEvent(new Event('DOMContentLoaded'));
        }, 500);
      });
    `;
    const headElem = docClone.querySelector('head') || docClone.appendChild(document.createElement('head'));
    headElem.appendChild(initScript);

    for (let i = 0; i < originalScripts.length; i++) {
      const origScript = originalScripts[i];
      const cloneScript = clonedScripts[i];
      
      // 移除安全限制，防止离线本地运行被拦截
      cloneScript.removeAttribute('integrity');
      cloneScript.removeAttribute('crossorigin');
      cloneScript.removeAttribute('nonce');

      if (origScript.src) {
        try {
          const absoluteSrc = new URL(origScript.src, location.href).href;
          const scriptText = await fetchText(absoluteSrc);
          if (scriptText) {
            const newScript = document.createElement('script');
            // 防止脚本内容包含 </script> 导致外部 HTML 结构破坏而引起布局错乱
            newScript.textContent = scriptText.replace(/<\/script/gi, '<\\/script');
            
            // 复制原有属性，特别注意保留 type="module", defer 等，这对于现代 JS 框架至关重要
            Array.from(cloneScript.attributes).forEach(attr => {
              if (attr.name !== 'src' && attr.name !== 'integrity' && attr.name !== 'crossorigin' && attr.name !== 'nonce') {
                  newScript.setAttribute(attr.name, attr.value);
              }
            });
            
            // 移除 defer 和 async 属性，因为我们已经内联了，强行同步执行有时能解决依赖顺序问题
            // 但如果脚本是 module，则必须保留 type="module"
            if (newScript.hasAttribute('defer')) newScript.removeAttribute('defer');
            if (newScript.hasAttribute('async')) newScript.removeAttribute('async');

            cloneScript.parentNode.replaceChild(newScript, cloneScript);
          } else {
             cloneScript.src = absoluteSrc;
          }
        } catch(e) {
           cloneScript.src = new URL(origScript.src, location.href).href;
        }
      } else if (origScript.textContent) {
         // 处理本来就是内联的脚本
         const newScript = document.createElement('script');
         newScript.textContent = origScript.textContent;
         Array.from(cloneScript.attributes).forEach(attr => {
              if (attr.name !== 'integrity' && attr.name !== 'crossorigin' && attr.name !== 'nonce') {
                  newScript.setAttribute(attr.name, attr.value);
              }
         });
         cloneScript.parentNode.replaceChild(newScript, cloneScript);
      }
    }

    // 7. 处理视频
    updateStatus('正在处理视频...');
    const videos = docClone.querySelectorAll('video');
    for (let video of videos) {
      const src = video.src || (video.querySelector('source') && video.querySelector('source').src);
      if (src && !src.startsWith('data:') && !src.startsWith('blob:')) {
        try {
          const absoluteSrc = new URL(src, location.href).href;
          const base64 = await fetchAsBase64(absoluteSrc);
          if (base64) {
            video.src = base64;
            video.removeAttribute('poster');
            video.querySelectorAll('source').forEach(s => s.remove());
          }
        } catch(e) {}
      }
    }

    // 8. 生成并下载最终的 HTML
    updateStatus('正在打包生成最终离线文件...');
    const finalHtml = '<!DOCTYPE html>\n<html>' + docClone.innerHTML + '</html>';
    const blob = new Blob([finalHtml], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    let title = document.title.replace(/[\\/:*?"<>|]/g, ''); 
    if (!title) title = '网页离线保存';
    a.download = title + '.html';
    
    // 触发下载
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    chrome.runtime.sendMessage({ action: 'save_complete' });

  } catch (e) {
    console.error(e);
    chrome.runtime.sendMessage({ action: 'save_error', error: e.message });
  }
}