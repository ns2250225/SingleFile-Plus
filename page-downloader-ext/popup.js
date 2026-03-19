// popup.js
document.getElementById('saveBtn').addEventListener('click', async () => {
  const btn = document.getElementById('saveBtn');
  const status = document.getElementById('status');
  const spinner = document.getElementById('spinner');
  
  btn.disabled = true;
  spinner.style.display = 'block';
  status.textContent = '正在准备执行...';

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    // 注入 content script
    chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['content.js']
    }, () => {
      // 发送开始消息
      chrome.tabs.sendMessage(tab.id, { action: "start_saving" }, (response) => {
        if (chrome.runtime.lastError) {
          status.textContent = '无法在此页面执行 (可能是一个受限页面如 chrome:// 或插件页面)。';
          btn.disabled = false;
          spinner.style.display = 'none';
        } else {
          status.textContent = '已连接到页面，开始处理...';
        }
      });
    });
  } catch (err) {
    status.textContent = '错误: ' + err.message;
    btn.disabled = false;
    spinner.style.display = 'none';
  }
});

// 监听来自 content script 的状态更新
chrome.runtime.onMessage.addListener((message) => {
  if (message.action === 'status_update') {
    document.getElementById('status').textContent = message.text;
  } else if (message.action === 'save_complete') {
    document.getElementById('status').textContent = '✅ 保存成功！文件已开始下载。';
    document.getElementById('saveBtn').disabled = false;
    document.getElementById('spinner').style.display = 'none';
  } else if (message.action === 'save_error') {
    document.getElementById('status').textContent = '❌ 发生错误: ' + message.error;
    document.getElementById('saveBtn').disabled = false;
    document.getElementById('spinner').style.display = 'none';
  }
});