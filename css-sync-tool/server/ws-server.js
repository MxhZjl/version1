/**
 * WebSocket服务器 - 接收浏览器端的CSS修改消息
 */
const WebSocket = require('ws');

class WSServer {
  constructor(options = {}) {
    this.port = options.port || 3456;
    this.wss = null;
    this.clients = new Set();
    this.onMessage = options.onMessage || (() => {});
    this.onConnect = options.onConnect || (() => {});
    this.onDisconnect = options.onDisconnect || (() => {});
  }

  start() {
    return new Promise((resolve, reject) => {
      try {
        this.wss = new WebSocket.Server({ port: this.port });

        this.wss.on('connection', (ws, req) => {
          const clientId = this._generateClientId();
          ws.clientId = clientId;
          this.clients.add(ws);

          console.log(`[WS] 客户端连接: ${clientId}`);
          this.onConnect(clientId);

          ws.on('message', (data) => {
            try {
              const message = JSON.parse(data.toString());
              console.log(`[WS] 收到消息:`, message.type);
              this.onMessage(message, ws);
            } catch (err) {
              console.error('[WS] 消息解析错误:', err.message);
            }
          });

          ws.on('close', () => {
            this.clients.delete(ws);
            console.log(`[WS] 客户端断开: ${clientId}`);
            this.onDisconnect(clientId);
          });

          ws.on('error', (err) => {
            console.error(`[WS] 客户端错误:`, err.message);
          });

          // 发送欢迎消息
          ws.send(JSON.stringify({
            type: 'connected',
            clientId: clientId,
            message: 'CSS Sync Tool 已连接'
          }));
        });

        this.wss.on('listening', () => {
          console.log(`[WS] WebSocket服务器启动在端口 ${this.port}`);
          resolve();
        });

        this.wss.on('error', (err) => {
          console.error('[WS] 服务器错误:', err.message);
          reject(err);
        });
      } catch (err) {
        reject(err);
      }
    });
  }

  /**
   * 广播消息给所有客户端
   */
  broadcast(message) {
    const data = JSON.stringify(message);
    this.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(data);
      }
    });
  }

  /**
   * 发送消息给特定客户端
   */
  sendTo(clientId, message) {
    const data = JSON.stringify(message);
    this.clients.forEach((client) => {
      if (client.clientId === clientId && client.readyState === WebSocket.OPEN) {
        client.send(data);
      }
    });
  }

  /**
   * 发送操作结果回复
   */
  sendResult(ws, success, data = {}) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({
        type: 'result',
        success,
        ...data
      }));
    }
  }

  stop() {
    return new Promise((resolve) => {
      if (this.wss) {
        this.wss.close(() => {
          console.log('[WS] WebSocket服务器已停止');
          resolve();
        });
      } else {
        resolve();
      }
    });
  }

  _generateClientId() {
    return `client_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }
}

module.exports = WSServer;
