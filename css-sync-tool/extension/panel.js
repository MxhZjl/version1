/**
 * CSS Sync Tool - DevTools Panel
 */

// DOM Elements
const statusDot = document.getElementById('statusDot');
const statusText = document.getElementById('statusText');
const resourcesList = document.getElementById('resourcesList');
const logContainer = document.getElementById('logContainer');
const connectBtn = document.getElementById('connectBtn');
const clearBtn = document.getElementById('clearBtn');

// State
let isConnected = false;
let logs = [];

/**
 * Update connection status display
 */
function updateStatus(connected) {
  isConnected = connected;
  statusDot.className = 'status-dot' + (connected ? ' connected' : '');
  statusText.textContent = connected ? 'Connected' : 'Disconnected';
  connectBtn.textContent = connected ? 'Disconnect' : 'Connect';
}

/**
 * Add log entry
 */
function addLog(message, type = 'info') {
  const time = new Date().toLocaleTimeString();
  logs.push({ time, message, type });

  // Keep only last 100 logs
  if (logs.length > 100) {
    logs = logs.slice(-100);
  }

  renderLogs();
}

/**
 * Render logs
 */
function renderLogs() {
  if (logs.length === 0) {
    logContainer.innerHTML = '<div class="empty-state">No activity yet</div>';
    return;
  }

  logContainer.innerHTML = logs.map(log => `
    <div class="log-entry ${log.type}">
      <span class="log-time">${log.time}</span>
      ${log.message}
    </div>
  `).join('');

  // Scroll to bottom
  logContainer.scrollTop = logContainer.scrollHeight;
}

/**
 * Update resources list
 */
function updateResources(resources) {
  if (!resources || resources.length === 0) {
    resourcesList.innerHTML = '<div class="empty-state">No stylesheets detected</div>';
    return;
  }

  resourcesList.innerHTML = resources.map(r => {
    const displayUrl = r.url || '(inline style)';
    const typeLabel = r.isInline ? '<span class="inline-tag">inline</span>' : '';
    return `<div class="resource-item">${typeLabel}${displayUrl}</div>`;
  }).join('');
}

/**
 * Initialize
 */
function init() {
  // Get initial status
  chrome.runtime.sendMessage({ type: 'get-status' }, (response) => {
    if (response) {
      updateStatus(response.connected);
    }
  });

  // Get tracked resources
  chrome.runtime.sendMessage({ type: 'get-resources' }, (response) => {
    if (response && response.resources) {
      updateResources(response.resources);
    }
  });

  // Listen for messages
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    switch (message.type) {
      case 'connection-status':
        updateStatus(message.connected);
        addLog(message.connected ? 'Connected to server' : 'Disconnected from server',
               message.connected ? 'success' : 'error');
        break;

      case 'sync-result':
        addLog(message.message, message.success ? 'success' : 'error');
        break;

      case 'css-changes':
      case 'css-changes-log':
        if (message.changes) {
          message.changes.forEach(change => {
            const action = change.type === 'remove' ? 'removed' : 'changed';
            addLog(`${change.selector} { ${change.property}: ${change.oldValue} → ${change.newValue} }`, 'info');
          });
        }
        break;

      case 'resources-updated':
        updateResources(message.resources);
        break;
    }
  });
}

// Event listeners
connectBtn.addEventListener('click', () => {
  if (isConnected) {
    chrome.runtime.sendMessage({ type: 'disconnect' });
  } else {
    chrome.runtime.sendMessage({ type: 'connect' });
  }
});

clearBtn.addEventListener('click', () => {
  logs = [];
  renderLogs();
});

// Initialize
init();
addLog('CSS Sync Tool initialized', 'info');
