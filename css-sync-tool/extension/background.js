/**
 * CSS Sync Tool - Background Service Worker
 * Handles WebSocket connection to the sync server
 */

// Configuration
const CONFIG = {
  wsUrl: 'ws://localhost:3456',
  reconnectInterval: 3000
};

// State
let ws = null;
let connected = false;
let reconnectTimer = null;
let pendingMessages = [];
let trackedResources = [];

/**
 * Connect to WebSocket server
 */
function connect() {
  if (ws && ws.readyState === WebSocket.OPEN) {
    return;
  }

  console.log('[CSS Sync BG] Connecting to server...');

  try {
    ws = new WebSocket(CONFIG.wsUrl);

    ws.onopen = () => {
      connected = true;
      console.log('[CSS Sync BG] Connected to server');
      pendingMessages.forEach(msg => ws.send(JSON.stringify(msg)));
      pendingMessages = [];
      broadcastStatus({ connected: true });
    };

    ws.onclose = () => {
      connected = false;
      console.log('[CSS Sync BG] Disconnected from server');
      broadcastStatus({ connected: false });
      scheduleReconnect();
    };

    ws.onerror = (error) => {
      console.error('[CSS Sync BG] WebSocket error:', error);
    };

    ws.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data);
        handleServerMessage(message);
      } catch (err) {
        console.error('[CSS Sync BG] Failed to parse message:', err);
      }
    };
  } catch (err) {
    console.error('[CSS Sync BG] Failed to connect:', err);
    scheduleReconnect();
  }
}

function scheduleReconnect() {
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(connect, CONFIG.reconnectInterval);
}

function handleServerMessage(message) {
  console.log('[CSS Sync BG] Server message:', message);
  if (message.type === 'result') {
    chrome.runtime.sendMessage({
      type: 'sync-result',
      success: message.success,
      message: message.message
    }).catch(() => {});
  }
}

function sendToServer(message) {
  if (connected && ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(message));
    console.log('[CSS Sync BG] Sent to server:', message);
    return true;
  } else {
    pendingMessages.push(message);
    connect();
    return false;
  }
}

function broadcastStatus(status) {
  chrome.runtime.sendMessage({
    type: 'connection-status',
    ...status
  }).catch(() => {});
}

/**
 * Handle messages from devtools/panel
 */
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  console.log('[CSS Sync BG] Received:', message.type);

  switch (message.type) {
    case 'css-changes':
      // Forward CSS changes to server
      if (message.changes && message.changes.length > 0) {
        message.changes.forEach(change => {
          sendToServer({
            type: 'css-change',
            data: {
              sourceMapURL: message.url,
              selector: change.selector,
              property: change.property,
              oldValue: change.oldValue,
              newValue: change.newValue,
              isInline: message.isInline
            }
          });
        });

        // Also notify panel about changes
        chrome.runtime.sendMessage({
          type: 'css-changes-log',
          url: message.url,
          changes: message.changes
        }).catch(() => {});
      }
      sendResponse({ sent: true });
      break;

    case 'get-status':
      sendResponse({ connected });
      break;

    case 'get-resources':
      sendResponse({ resources: trackedResources });
      break;

    case 'update-resources':
      trackedResources = message.resources || [];
      chrome.runtime.sendMessage({
        type: 'resources-updated',
        resources: trackedResources
      }).catch(() => {});
      sendResponse({ updated: true });
      break;

    case 'connect':
      connect();
      sendResponse({ connecting: true });
      break;

    case 'disconnect':
      if (ws) ws.close();
      sendResponse({ disconnected: true });
      break;

    default:
      sendResponse({ ok: true });
  }

  return true;
});

// Initialize
connect();

// Keep alive
setInterval(() => {
  if (!connected) connect();
}, 30000);
