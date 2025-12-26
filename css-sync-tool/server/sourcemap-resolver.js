/**
 * SourceMap解析器 - 将编译后的CSS位置映射回源文件位置
 */
const { SourceMapConsumer } = require('source-map');
const fs = require('fs');
const path = require('path');

class SourceMapResolver {
  constructor(options = {}) {
    this.projectRoot = options.projectRoot || process.cwd();
    this.sourceMapCache = new Map(); // 缓存已解析的sourcemap
  }

  /**
   * 从URL中提取sourcemap路径
   * @param {string} cssUrl - CSS文件的URL
   * @returns {string|null} sourcemap文件路径
   */
  async getSourceMapPath(cssUrl) {
    // 尝试多种方式获取sourcemap路径

    // 1. 直接使用.map后缀
    const mapPath = cssUrl + '.map';
    if (await this._fileExists(mapPath)) {
      return mapPath;
    }

    // 2. 读取CSS文件查找sourceMappingURL注释
    try {
      const cssPath = this._urlToPath(cssUrl);
      if (await this._fileExists(cssPath)) {
        const cssContent = await fs.promises.readFile(cssPath, 'utf-8');
        const match = cssContent.match(/\/\*[#@]\s*sourceMappingURL=([^\s*]+)\s*\*\//);
        if (match) {
          const mapUrl = match[1];
          // 处理相对路径
          if (!path.isAbsolute(mapUrl)) {
            return path.resolve(path.dirname(cssPath), mapUrl);
          }
          return mapUrl;
        }
      }
    } catch (err) {
      console.error('[SourceMap] 读取CSS文件失败:', err.message);
    }

    return null;
  }

  /**
   * 解析sourcemap并返回源文件位置
   * @param {object} params
   * @param {string} params.sourceMapPath - sourcemap文件路径或内容
   * @param {number} params.line - 编译后的行号（1-based）
   * @param {number} params.column - 编译后的列号（0-based）
   * @returns {object|null} { source, line, column, name }
   */
  async resolve(params) {
    const { sourceMapPath, line, column } = params;

    try {
      let consumer = this.sourceMapCache.get(sourceMapPath);

      if (!consumer) {
        let rawSourceMap;

        // 判断是路径还是内容
        if (sourceMapPath.startsWith('{')) {
          rawSourceMap = JSON.parse(sourceMapPath);
        } else {
          const mapContent = await fs.promises.readFile(sourceMapPath, 'utf-8');
          rawSourceMap = JSON.parse(mapContent);
        }

        consumer = await new SourceMapConsumer(rawSourceMap);
        this.sourceMapCache.set(sourceMapPath, consumer);
      }

      // 执行位置映射
      const originalPosition = consumer.originalPositionFor({
        line: line,
        column: column
      });

      if (originalPosition.source) {
        // 解析源文件路径
        let sourcePath = originalPosition.source;

        // 处理webpack://等协议前缀
        sourcePath = sourcePath.replace(/^webpack:\/\/[^/]*\//, '');
        sourcePath = sourcePath.replace(/^\/?/, '');

        // 转换为绝对路径
        if (!path.isAbsolute(sourcePath)) {
          sourcePath = path.resolve(this.projectRoot, sourcePath);
        }

        return {
          source: sourcePath,
          line: originalPosition.line,
          column: originalPosition.column,
          name: originalPosition.name
        };
      }

      return null;
    } catch (err) {
      console.error('[SourceMap] 解析失败:', err.message);
      return null;
    }
  }

  /**
   * 批量解析 - 为同一个sourcemap解析多个位置
   */
  async resolveMultiple(sourceMapPath, positions) {
    const results = [];
    for (const pos of positions) {
      const result = await this.resolve({
        sourceMapPath,
        line: pos.line,
        column: pos.column
      });
      results.push(result);
    }
    return results;
  }

  /**
   * 清除缓存
   */
  clearCache() {
    this.sourceMapCache.forEach((consumer) => {
      if (consumer.destroy) {
        consumer.destroy();
      }
    });
    this.sourceMapCache.clear();
  }

  /**
   * 将URL转换为本地文件路径
   */
  _urlToPath(url) {
    // 移除协议前缀
    let filePath = url.replace(/^https?:\/\/[^/]+/, '');

    // 处理查询参数
    filePath = filePath.split('?')[0];

    // 处理 webpack dev server 的特殊路径
    // 例如: /static/css/app.css -> src/assets/css/app.css
    const webpackMappings = [
      { from: /^\/static\/css\//, to: 'src/assets/css/' },
      { from: /^\/static\//, to: 'src/assets/' },
      { from: /^\/css\//, to: 'src/css/' },
      { from: /^\/assets\//, to: 'src/assets/' }
    ];

    for (const mapping of webpackMappings) {
      if (mapping.from.test(filePath)) {
        const mappedPath = filePath.replace(mapping.from, mapping.to);
        const fullPath = path.join(this.projectRoot, mappedPath);
        if (fs.existsSync(fullPath)) {
          return fullPath;
        }
      }
    }

    // 转换为本地路径
    if (!path.isAbsolute(filePath)) {
      filePath = path.join(this.projectRoot, filePath);
    }

    return filePath;
  }

  /**
   * 尝试多种路径查找源文件
   */
  async findSourceFile(cssUrl, selector) {
    // 尝试直接路径
    let filePath = this._urlToPath(cssUrl);
    if (await this._fileExists(filePath)) {
      return filePath;
    }

    // 尝试在常见目录中搜索
    const searchDirs = ['src', 'assets', 'styles', 'css'];
    const fileName = path.basename(filePath);

    for (const dir of searchDirs) {
      const searchPath = path.join(this.projectRoot, dir);
      const found = await this._searchFile(searchPath, fileName);
      if (found) {
        return found;
      }
    }

    return null;
  }

  /**
   * 递归搜索文件
   */
  async _searchFile(dir, fileName) {
    try {
      const entries = await fs.promises.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules') {
          const found = await this._searchFile(fullPath, fileName);
          if (found) return found;
        } else if (entry.isFile() && entry.name === fileName) {
          return fullPath;
        }
      }
    } catch (err) {
      // Ignore errors
    }
    return null;
  }

  async _fileExists(filePath) {
    try {
      await fs.promises.access(filePath);
      return true;
    } catch {
      return false;
    }
  }
}

module.exports = SourceMapResolver;
