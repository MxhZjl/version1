/**
 * CSS Sync Tool - 浏览器端注入脚本
 * 监听DevTools中的CSS修改并同步到服务端
 */
(function() {
  'use strict';

  // 配置
  const CONFIG = {
    wsUrl: 'ws://localhost:8081',
    reconnectInterval: 3000,
    debug: true
  };

  // 日志函数
  const log = (...args) => CONFIG.debug && console.log('[CSS-Sync]', ...args);
  const warn = (...args) => console.warn('[CSS-Sync]', ...args);
  const error = (...args) => console.error('[CSS-Sync]', ...args);

  // WebSocket连接
  let ws = null;
  let connected = false;
  let reconnectTimer = null;

  /**
   * 连接到WebSocket服务器
   */
  function connect() {
    if (ws && ws.readyState === WebSocket.OPEN) {
      return;
    }

    log('正在连接到服务器...');
    ws = new WebSocket(CONFIG.wsUrl);

    ws.onopen = () => {
      connected = true;
      log('已连接到CSS Sync服务器');
      showNotification('CSS Sync 已连接', 'success');
    };

    ws.onclose = () => {
      connected = false;
      log('连接已断开，稍后重连...');
      scheduleReconnect();
    };

    ws.onerror = (err) => {
      error('WebSocket错误:', err);
    };

    ws.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data);
        handleServerMessage(message);
      } catch (err) {
        error('解析消息失败:', err);
      }
    };
  }

  /**
   * 安排重连
   */
  function scheduleReconnect() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
    }
    reconnectTimer = setTimeout(connect, CONFIG.reconnectInterval);
  }

  /**
   * 处理服务器消息
   */
  function handleServerMessage(message) {
    log('收到服务器消息:', message);

    if (message.type === 'result') {
      if (message.success) {
        showNotification(message.message || 'CSS修改已同步', 'success');
      } else {
        showNotification(message.message || '同步失败', 'error');
      }
    }
  }

  /**
   * 发送消息到服务器
   */
  function send(type, data) {
    if (!connected || !ws) {
      warn('未连接到服务器');
      return false;
    }

    ws.send(JSON.stringify({ type, data }));
    return true;
  }

  /**
   * 发送CSS修改
   */
  function sendCSSChange(change) {
    log('发送CSS修改:', change);
    return send('css-change', change);
  }

  // ============================================
  // 核心：监听CSS修改
  // ============================================

  // 存储原始的setProperty方法
  const originalSetProperty = CSSStyleDeclaration.prototype.setProperty;
  const originalRemoveProperty = CSSStyleDeclaration.prototype.removeProperty;

  // 存储样式表信息缓存
  const styleSheetCache = new Map();

  /**
   * 获取样式表信息（包括SourceMap）
   */
  function getStyleSheetInfo(styleSheet) {
    if (!styleSheet) return null;

    const href = styleSheet.href;
    if (styleSheetCache.has(href)) {
      return styleSheetCache.get(href);
    }

    const info = {
      href: href,
      sourceMapURL: null,
      sourceMapContent: null
    };

    // 尝试从样式表中提取sourceMappingURL
    try {
      if (styleSheet.cssRules) {
        const lastRule = styleSheet.cssRules[styleSheet.cssRules.length - 1];
        if (lastRule && lastRule.cssText) {
          const match = lastRule.cssText.match(/\/\*[#@]\s*sourceMappingURL=([^\s*]+)\s*\*\//);
          if (match) {
            info.sourceMapURL = match[1];
          }
        }
      }
    } catch (e) {
      // 跨域样式表可能无法访问
    }

    // 如果有href，尝试构造sourceMapURL
    if (href && !info.sourceMapURL) {
      info.sourceMapURL = href + '.map';
    }

    styleSheetCache.set(href, info);
    return info;
  }

  /**
   * 查找元素对应的CSS规则
   */
  function findMatchingRule(element, property) {
    const sheets = document.styleSheets;
    const matches = [];

    for (let i = 0; i < sheets.length; i++) {
      const sheet = sheets[i];
      try {
        const rules = sheet.cssRules || sheet.rules;
        if (!rules) continue;

        for (let j = 0; j < rules.length; j++) {
          const rule = rules[j];
          if (rule.type !== CSSRule.STYLE_RULE) continue;

          // 检查选择器是否匹配当前元素
          try {
            if (element.matches(rule.selectorText)) {
              // 检查是否有这个属性
              if (rule.style.getPropertyValue(property)) {
                matches.push({
                  rule: rule,
                  selector: rule.selectorText,
                  sheet: sheet,
                  index: j
                });
              }
            }
          } catch (e) {
            // 某些选择器可能无法匹配
          }
        }
      } catch (e) {
        // 跨域样式表
      }
    }

    // 返回最后一个匹配（最高优先级）
    return matches.length > 0 ? matches[matches.length - 1] : null;
  }

  /**
   * 获取规则在样式表中的位置
   */
  function getRulePosition(sheet, ruleIndex) {
    try {
      const rules = sheet.cssRules || sheet.rules;
      let line = 1;
      let column = 1;

      // 计算行号（简化版本）
      for (let i = 0; i < ruleIndex; i++) {
        const rule = rules[i];
        if (rule.cssText) {
          const lines = rule.cssText.split('\n');
          line += lines.length - 1;
        }
      }

      return { line, column };
    } catch (e) {
      return { line: 1, column: 1 };
    }
  }

  /**
   * 监听直接样式修改（element.style.xxx = xxx）
   */
  function watchInlineStyles() {
    // 拦截setProperty
    CSSStyleDeclaration.prototype.setProperty = function(property, value, priority) {
      const oldValue = this.getPropertyValue(property);

      // 调用原始方法
      originalSetProperty.call(this, property, value, priority);

      // 检查是否是内联样式修改
      if (this.parentRule) {
        // 这是样式规则的修改
        handleStyleRuleChange(this.parentRule, property, oldValue, value);
      }
    };
  }

  /**
   * 处理样式规则修改
   */
  function handleStyleRuleChange(rule, property, oldValue, newValue) {
    if (oldValue === newValue) return;

    const sheet = rule.parentStyleSheet;
    const sheetInfo = getStyleSheetInfo(sheet);

    // 查找规则位置
    let ruleIndex = -1;
    try {
      const rules = sheet.cssRules || sheet.rules;
      for (let i = 0; i < rules.length; i++) {
        if (rules[i] === rule) {
          ruleIndex = i;
          break;
        }
      }
    } catch (e) {}

    const position = ruleIndex >= 0 ? getRulePosition(sheet, ruleIndex) : { line: 1, column: 1 };

    const change = {
      selector: rule.selectorText,
      property: property,
      oldValue: oldValue,
      newValue: newValue,
      sourceMapURL: sheetInfo ? sheetInfo.href : null,
      generatedLine: position.line,
      generatedColumn: position.column
    };

    sendCSSChange(change);
  }

  /**
   * 使用MutationObserver监听DOM样式变化
   */
  function watchDOMStyles() {
    const observer = new MutationObserver((mutations) => {
      mutations.forEach((mutation) => {
        if (mutation.type === 'attributes' && mutation.attributeName === 'style') {
          // 处理内联样式修改
          const element = mutation.target;
          log('检测到内联样式变化:', element);
          // 内联样式变化通常需要特殊处理
        }
      });
    });

    observer.observe(document.body, {
      attributes: true,
      attributeFilter: ['style'],
      subtree: true
    });
  }

  /**
   * 监听StyleSheet修改
   * 通过定期检查样式表内容变化
   */
  function watchStyleSheets() {
    const styleCache = new Map();

    // 初始化缓存
    function initCache() {
      const sheets = document.styleSheets;
      for (let i = 0; i < sheets.length; i++) {
        try {
          const sheet = sheets[i];
          const rules = sheet.cssRules || sheet.rules;
          if (rules) {
            const content = Array.from(rules).map(r => r.cssText).join('\n');
            styleCache.set(sheet, content);
          }
        } catch (e) {}
      }
    }

    // 检查变化
    function checkChanges() {
      const sheets = document.styleSheets;
      for (let i = 0; i < sheets.length; i++) {
        try {
          const sheet = sheets[i];
          const rules = sheet.cssRules || sheet.rules;
          if (!rules) continue;

          const newContent = Array.from(rules).map(r => r.cssText).join('\n');
          const oldContent = styleCache.get(sheet);

          if (oldContent && oldContent !== newContent) {
            log('检测到样式表变化:', sheet.href);
            // 分析具体变化
            analyzeStyleSheetChanges(sheet, oldContent, newContent);
          }

          styleCache.set(sheet, newContent);
        } catch (e) {}
      }
    }

    initCache();
    // 每500ms检查一次
    setInterval(checkChanges, 500);
  }

  /**
   * 分析样式表变化
   */
  function analyzeStyleSheetChanges(sheet, oldContent, newContent) {
    // 简单的diff分析
    const oldLines = oldContent.split('\n');
    const newLines = newContent.split('\n');

    const sheetInfo = getStyleSheetInfo(sheet);

    for (let i = 0; i < Math.max(oldLines.length, newLines.length); i++) {
      const oldLine = oldLines[i] || '';
      const newLine = newLines[i] || '';

      if (oldLine !== newLine) {
        // 尝试解析变化
        const changeInfo = parseLineChange(oldLine, newLine, i + 1);
        if (changeInfo) {
          const change = {
            ...changeInfo,
            sourceMapURL: sheetInfo ? sheetInfo.href : null,
            generatedLine: i + 1,
            generatedColumn: 1
          };
          sendCSSChange(change);
        }
      }
    }
  }

  /**
   * 解析行变化
   */
  function parseLineChange(oldLine, newLine, lineNum) {
    // 尝试解析属性变化: property: oldValue -> property: newValue
    const oldMatch = oldLine.match(/^\s*([\w-]+)\s*:\s*([^;]+)/);
    const newMatch = newLine.match(/^\s*([\w-]+)\s*:\s*([^;]+)/);

    if (oldMatch && newMatch && oldMatch[1] === newMatch[1]) {
      return {
        property: newMatch[1],
        oldValue: oldMatch[2].trim(),
        newValue: newMatch[2].trim(),
        selector: '' // 需要向上查找选择器
      };
    }

    return null;
  }

  // ============================================
  // UI通知
  // ============================================

  /**
   * 显示通知
   */
  function showNotification(message, type = 'info') {
    const notification = document.createElement('div');
    notification.style.cssText = `
      position: fixed;
      bottom: 20px;
      right: 20px;
      padding: 12px 20px;
      border-radius: 6px;
      color: white;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      font-size: 14px;
      z-index: 999999;
      box-shadow: 0 4px 12px rgba(0,0,0,0.15);
      transition: all 0.3s ease;
      background: ${type === 'success' ? '#10b981' : type === 'error' ? '#ef4444' : '#3b82f6'};
    `;
    notification.textContent = message;

    document.body.appendChild(notification);

    setTimeout(() => {
      notification.style.opacity = '0';
      notification.style.transform = 'translateY(20px)';
      setTimeout(() => notification.remove(), 300);
    }, 3000);
  }

  // ============================================
  // 初始化
  // ============================================

  function init() {
    log('CSS Sync Tool 初始化中...');

    // 连接服务器
    connect();

    // 启动监听
    watchInlineStyles();
    watchDOMStyles();
    watchStyleSheets();

    log('CSS Sync Tool 已启动');

    // 暴露全局API
    window.__CSS_SYNC__ = {
      connect,
      sendCSSChange,
      isConnected: () => connected
    };
  }

  // 等待DOM加载完成
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
