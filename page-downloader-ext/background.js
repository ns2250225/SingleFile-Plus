// background.js
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'fetch_resource') {
    fetch(request.url)
      .then(response => {
        if (!response.ok) throw new Error('Network response was not ok');
        return response.blob();
      })
      .then(blob => {
        // 强制修正 SVG 的 MIME 类型，防止 CDN 返回错误的类型导致 base64 后不渲染或不执行动画
        if (request.url.toLowerCase().includes('.svg')) {
           blob = new Blob([blob], { type: 'image/svg+xml' });
        }
        const reader = new FileReader();
        reader.onloadend = () => {
          sendResponse({ success: true, dataUrl: reader.result });
        };
        reader.readAsDataURL(blob);
      })
      .catch(error => {
        sendResponse({ success: false, error: error.toString() });
      });
    return true; // Keep message channel open for async response
  } else if (request.action === 'fetch_text') {
    fetch(request.url)
      .then(response => {
        if (!response.ok) throw new Error('Network response was not ok');
        return response.text();
      })
      .then(text => {
        sendResponse({ success: true, text: text });
      })
      .catch(error => {
        sendResponse({ success: false, error: error.toString() });
      });
    return true;
  }
});