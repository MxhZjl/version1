/**
 * CSS Sync Tool 服务入口
 */
const express = require('express');
const path = require('path');
const WSServer = require('./ws-server');
const SourceMapResolver = require('./sourcemap-resolver');
const CSSWriter = require('./css-writer');

class CSSSyncServer {
  constructor(options = {}) {
    this.port = options.port || 3456;
    this.httpPort = options.httpPort || this.port + 1;
    this.projectRoot = options.projectRoot || process.cwd();

    this.app = express();
    this.wsServer = new WSServer({
      port: this.port,
      onMessage: this.handleMessage.bind(this)
    });
    this.sourceMapResolver = new SourceMapResolver({
      projectRoot: this.projectRoot
    });
    this.cssWriter = new CSSWriter({
      projectRoot: this.projectRoot,
      backup: options.backup !== false
    });

    this._setupHttpServer();
  }

  /**
   * 设置HTTP服务器（提供注入脚本）
   */
  _setupHttpServer() {
    // CORS设置
    this.app.use((req, res, next) => {
      res.header('Access-Control-Allow-Origin', '*');
      res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.header('Access-Control-Allow-Headers', 'Content-Type');
      next();
    });

    // 提供客户端脚本
    this.app.use('/client', express.static(path.join(__dirname, '../client')));

    // 主注入脚本入口
    this.app.get('/injector.js', (req, res) => {
      res.sendFile(path.join(__dirname, '../client/injector.js'));
    });

    // 健康检查
    this.app.get('/health', (req, res) => {
      res.json({ status: 'ok', wsPort: this.port });
    });

    // 配置信息
    this.app.get('/config', (req, res) => {
      res.json({
        wsPort: this.port,
        projectRoot: this.projectRoot
      });
    });
  }

  /**
   * 处理来自浏览器的消息
   */
  async handleMessage(message, ws) {
    const { type, data } = message;

    switch (type) {
      case 'css-change':
        await this.handleCSSChange(data, ws);
        break;

      case 'ping':
        this.wsServer.sendResult(ws, true, { type: 'pong' });
        break;

      case 'get-sourcemap':
        await this.handleGetSourceMap(data, ws);
        break;

      default:
        console.log(`[Server] 未知消息类型: ${type}`);
    }
  }

  /**
   * 处理CSS修改
   */
  async handleCSSChange(data, ws) {
    console.log('[Server] 收到CSS修改:', data);

    const {
      sourceMapURL,
      sourceMapContent,
      generatedLine,
      generatedColumn,
      selector,
      property,
      newValue,
      oldValue
    } = data;

    try {
      // 1. 解析SourceMap获取源文件位置
      let sourceLocation = null;

      if (sourceMapContent) {
        // 使用内联的sourcemap内容
        sourceLocation = await this.sourceMapResolver.resolve({
          sourceMapPath: sourceMapContent,
          line: generatedLine,
          column: generatedColumn
        });
      } else if (sourceMapURL) {
        // 使用sourcemap URL
        const mapPath = await this.sourceMapResolver.getSourceMapPath(sourceMapURL);
        if (mapPath) {
          sourceLocation = await this.sourceMapResolver.resolve({
            sourceMapPath: mapPath,
            line: generatedLine,
            column: generatedColumn
          });
        }
      }

      // 备用方案1：直接通过URL路径查找文件
      if (!sourceLocation && sourceMapURL) {
        console.log('[Server] SourceMap解析失败，尝试直接查找文件');
        const directPath = await this.sourceMapResolver.findSourceFile(sourceMapURL, selector);
        if (directPath) {
          sourceLocation = {
            source: directPath,
            line: generatedLine || 1,
            column: generatedColumn || 0
          };
          console.log('[Server] 通过直接路径找到文件:', directPath);
        }
      }

      // 备用方案2：在项目中搜索包含该选择器的文件
      if (!sourceLocation && selector) {
        console.log('[Server] 尝试通过选择器搜索源文件');
        const foundFile = await this._searchBySelector(selector, property);
        if (foundFile) {
          sourceLocation = {
            source: foundFile.path,
            line: foundFile.line,
            column: 0
          };
          console.log('[Server] 通过选择器找到文件:', foundFile.path);
        }
      }

      if (!sourceLocation) {
        console.log('[Server] 无法定位源文件');
        this.wsServer.sendResult(ws, false, {
          message: `无法定位源文件。选择器: ${selector}, URL: ${sourceMapURL}`
        });
        return;
      }

      console.log('[Server] 源文件位置:', sourceLocation);

      // 2. 写入修改到源文件
      const writeResult = await this.cssWriter.write({
        sourceFile: sourceLocation.source,
        line: sourceLocation.line,
        column: sourceLocation.column,
        selector,
        property,
        newValue
      });

      console.log('[Server] 写入结果:', writeResult);

      this.wsServer.sendResult(ws, writeResult.success, {
        message: writeResult.message,
        sourceFile: sourceLocation.source,
        line: sourceLocation.line
      });

    } catch (err) {
      console.error('[Server] 处理CSS修改失败:', err);
      this.wsServer.sendResult(ws, false, {
        message: `处理失败: ${err.message}`
      });
    }
  }

  /**
   * 通过选择器搜索源文件
   */
  async _searchBySelector(selector, property) {
    const fs = require('fs');
    const path = require('path');

    const searchExtensions = ['.css', '.scss', '.less', '.vue', '.styl', '.stylus'];
    const searchDirs = ['src', 'assets', 'styles', 'css', '.'];

    // 提取 Vue scoped ID (如 data-v-7016bec4)
    const scopedMatch = selector.match(/\[data-v-([a-f0-9]+)\]/);
    const scopedId = scopedMatch ? scopedMatch[1] : null;

    // 清理选择器：移除 Vue scoped 属性
    let cleanSelector = selector.replace(/\[data-v-[a-f0-9]+\]/g, '').trim();

    console.log('[Server] 搜索选择器:', cleanSelector, scopedId ? `(scoped: ${scopedId})` : '');

    const searchInDir = async (dir) => {
      try {
        const entries = await fs.promises.readdir(dir, { withFileTypes: true });
        for (const entry of entries) {
          const fullPath = path.join(dir, entry.name);

          if (entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules' && entry.name !== 'dist') {
            const found = await searchInDir(fullPath);
            if (found) return found;
          } else if (entry.isFile()) {
            const ext = path.extname(entry.name).toLowerCase();
            if (searchExtensions.includes(ext)) {
              const content = await fs.promises.readFile(fullPath, 'utf-8');

              // 搜索清理后的选择器
              const escapedSelector = cleanSelector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

              // 支持多种语法：CSS (.selector {), Stylus/Sass (.selector\n)
              const patterns = [
                new RegExp(escapedSelector + '\\s*\\{', 'g'),           // CSS: .helper {
                new RegExp(escapedSelector + '\\s*$', 'gm'),            // Stylus/Sass: .helper (行尾)
                new RegExp('^\\s*' + escapedSelector + '\\s*$', 'gm'),  // Stylus: .helper (单独一行)
                new RegExp(escapedSelector + '\\n', 'g'),               // Stylus: .helper\n
              ];

              for (const regex of patterns) {
                const match = regex.exec(content);
                if (match) {
                  // 计算行号
                  const beforeMatch = content.substring(0, match.index);
                  const line = (beforeMatch.match(/\n/g) || []).length + 1;
                  console.log('[Server] 找到匹配:', fullPath, 'line:', line);
                  return { path: fullPath, line };
                }
              }
            }
          }
        }
      } catch (err) {
        // Ignore errors
      }
      return null;
    };

    for (const dir of searchDirs) {
      const searchPath = dir === '.' ? this.projectRoot : path.join(this.projectRoot, dir);
      try {
        await fs.promises.access(searchPath);
        const found = await searchInDir(searchPath);
        if (found) return found;
      } catch (err) {
        // Directory doesn't exist
      }
    }

    return null;
  }

  /**
   * 获取SourceMap信息
   */
  async handleGetSourceMap(data, ws) {
    const { cssUrl } = data;
    const mapPath = await this.sourceMapResolver.getSourceMapPath(cssUrl);
    this.wsServer.sendResult(ws, !!mapPath, {
      sourceMapPath: mapPath
    });
  }

  /**
   * 启动服务
   */
  async start() {
    return new Promise((resolve, reject) => {
      // 启动WebSocket服务
      this.wsServer.start()
        .then(() => {
          // 启动HTTP服务
          this.httpServer = this.app.listen(this.httpPort, () => {
            console.log(`\n========================================`);
            console.log(`  CSS Sync Tool 已启动`);
            console.log(`========================================`);
            console.log(`  WebSocket: ws://localhost:${this.port}`);
            console.log(`  HTTP:      http://localhost:${this.httpPort}`);
            console.log(`  注入脚本:  http://localhost:${this.httpPort}/injector.js`);
            console.log(`  项目目录:  ${this.projectRoot}`);
            console.log(`========================================\n`);
            console.log(`使用方法:`);
            console.log(`  在你的HTML中添加:`);
            console.log(`  <script src="http://localhost:${this.httpPort}/injector.js"></script>\n`);
            resolve();
          });

          this.httpServer.on('error', reject);
        })
        .catch(reject);
    });
  }

  /**
   * 停止服务
   */
  async stop() {
    await this.wsServer.stop();
    if (this.httpServer) {
      this.httpServer.close();
    }
    this.sourceMapResolver.clearCache();
  }
}

module.exports = CSSSyncServer;

// 如果直接运行
if (require.main === module) {
  const server = new CSSSyncServer();
  server.start().catch(console.error);

  // 优雅退出
  process.on('SIGINT', async () => {
    console.log('\n正在关闭服务...');
    await server.stop();
    process.exit(0);
  });
}
