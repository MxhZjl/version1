/**
 * CSS写入模块 - 将修改写入到源文件
 */
const fs = require('fs');
const path = require('path');
const CSSParser = require('./css-parser');
const VueParser = require('./vue-parser');

class CSSWriter {
  constructor(options = {}) {
    this.projectRoot = options.projectRoot || process.cwd();
    this.cssParser = new CSSParser();
    this.vueParser = new VueParser();
    this.backup = options.backup !== false; // 默认开启备份
  }

  /**
   * 写入CSS修改
   * @param {object} change - 修改信息
   * @param {string} change.sourceFile - 源文件路径
   * @param {number} change.line - 行号
   * @param {number} change.column - 列号
   * @param {string} change.selector - CSS选择器
   * @param {string} change.property - CSS属性
   * @param {string} change.newValue - 新值
   * @returns {object} { success: boolean, message: string }
   */
  async write(change) {
    const { sourceFile, line, column, selector, property, newValue } = change;

    try {
      // 检查文件是否存在
      if (!await this._fileExists(sourceFile)) {
        return {
          success: false,
          message: `文件不存在: ${sourceFile}`
        };
      }

      // 读取文件内容
      const content = await fs.promises.readFile(sourceFile, 'utf-8');
      const ext = path.extname(sourceFile).toLowerCase();

      let result;

      // 根据文件类型处理
      if (ext === '.vue') {
        result = await this._writeToVueFile(content, sourceFile, change);
      } else if (['.css', '.scss', '.sass', '.less', '.styl'].includes(ext)) {
        result = await this._writeToCSSFile(content, sourceFile, change);
      } else {
        return {
          success: false,
          message: `不支持的文件类型: ${ext}`
        };
      }

      return result;
    } catch (err) {
      return {
        success: false,
        message: `写入失败: ${err.message}`
      };
    }
  }

  /**
   * 写入到CSS文件
   */
  async _writeToCSSFile(content, filePath, change) {
    const { selector, property, newValue, line } = change;

    // 尝试通过选择器和属性定位
    let result = this.cssParser.modifyProperty(content, selector, property, newValue);

    if (!result.modified && line) {
      // 如果选择器匹配失败，尝试通过行号定位
      result = this._modifyByLine(content, line, property, newValue);
    }

    if (result.modified) {
      // 创建备份
      if (this.backup) {
        await this._createBackup(filePath);
      }

      // 写入修改
      await fs.promises.writeFile(filePath, result.content, 'utf-8');

      return {
        success: true,
        message: `已修改 ${filePath}: ${selector} { ${property}: ${newValue} }`,
        location: result.location
      };
    }

    return {
      success: false,
      message: `无法定位到属性: ${selector} { ${property} }`
    };
  }

  /**
   * 写入到Vue文件
   */
  async _writeToVueFile(content, filePath, change) {
    const { selector, property, newValue, line } = change;

    // 解析Vue文件获取style块
    const styleBlocks = this.vueParser.extractStyles(content);

    if (styleBlocks.length === 0) {
      return {
        success: false,
        message: 'Vue文件中没有找到style块'
      };
    }

    // 计算源文件中的行偏移
    let modified = false;
    let newContent = content;

    for (const styleBlock of styleBlocks) {
      // 检查行号是否在这个style块范围内
      const blockStartLine = styleBlock.startLine;
      const blockEndLine = styleBlock.endLine;

      // 如果有行号，检查是否在当前块内
      if (line && (line < blockStartLine || line > blockEndLine)) {
        continue;
      }

      // 检查是否是 Stylus 或其他预处理器语法
      const isStylus = styleBlock.lang === 'stylus' || styleBlock.lang === 'styl';
      const isSass = styleBlock.lang === 'sass'; // 不是 scss

      let result;
      if (isStylus || isSass) {
        // 使用特殊的 Stylus/Sass 处理方法（基于缩进的语法）
        result = this._modifyStylusProperty(styleBlock.content, selector, property, newValue);
      } else {
        // 标准 CSS/SCSS/Less 语法
        result = this.cssParser.modifyProperty(styleBlock.content, selector, property, newValue);
      }

      if (result.modified) {
        // 替换整个style块的内容
        newContent = this.vueParser.replaceStyleContent(content, styleBlock.index, result.content);
        modified = true;
        break;
      }
    }

    if (modified) {
      // 创建备份
      if (this.backup) {
        await this._createBackup(filePath);
      }

      // 写入修改
      await fs.promises.writeFile(filePath, newContent, 'utf-8');

      return {
        success: true,
        message: `已修改 ${filePath}: ${selector} { ${property}: ${newValue} }`
      };
    }

    return {
      success: false,
      message: `无法在Vue文件中定位到属性: ${selector} { ${property} }`
    };
  }

  /**
   * 修改 Stylus/Sass 语法的属性（基于缩进，无大括号）
   */
  _modifyStylusProperty(content, selector, property, newValue) {
    const lines = content.split('\n');

    // 清理选择器中的 scoped 属性
    const cleanSelector = selector.replace(/\[data-v-[a-f0-9]+\]/g, '').trim();
    const escapedSelector = cleanSelector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    // 查找选择器行
    let selectorLineIndex = -1;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (line === cleanSelector || line.startsWith(cleanSelector + ',')) {
        selectorLineIndex = i;
        break;
      }
    }

    if (selectorLineIndex === -1) {
      return { content, modified: false };
    }

    // 获取选择器的缩进级别
    const selectorIndent = lines[selectorLineIndex].match(/^(\s*)/)[1].length;

    // 在选择器下方查找属性（缩进比选择器大的行）
    for (let i = selectorLineIndex + 1; i < lines.length; i++) {
      const line = lines[i];
      const trimmedLine = line.trim();

      // 跳过空行
      if (trimmedLine === '') continue;

      // 获取当前行的缩进
      const currentIndent = line.match(/^(\s*)/)[1].length;

      // 如果缩进小于或等于选择器，说明已经离开了这个规则块
      if (currentIndent <= selectorIndent && trimmedLine !== '') {
        break;
      }

      // 检查是否是目标属性（Stylus 语法：property value 或 property: value）
      const propRegex = new RegExp(`^(\\s*)(${property})\\s*[:=]?\\s*(.+)$`);
      const match = line.match(propRegex);

      if (match) {
        // 找到属性，替换值
        const indent = match[1];
        const hasColon = line.includes(':');
        const separator = hasColon ? ': ' : ' ';
        lines[i] = `${indent}${property}${separator}${newValue}`;

        return {
          content: lines.join('\n'),
          modified: true
        };
      }
    }

    return { content, modified: false };
  }

  /**
   * 通过行号直接修改
   */
  _modifyByLine(content, line, property, newValue) {
    const lines = content.split('\n');
    const targetLine = lines[line - 1];

    if (!targetLine) {
      return { content, modified: false };
    }

    // 匹配属性声明模式: property: value
    const regex = new RegExp(`(${property}\\s*:\\s*)([^;]+)(;?)`);
    const match = targetLine.match(regex);

    if (match) {
      lines[line - 1] = targetLine.replace(regex, `$1${newValue}$3`);
      return {
        content: lines.join('\n'),
        modified: true
      };
    }

    return { content, modified: false };
  }

  /**
   * 创建文件备份
   */
  async _createBackup(filePath) {
    const backupPath = `${filePath}.backup`;
    try {
      await fs.promises.copyFile(filePath, backupPath);
    } catch (err) {
      console.warn(`[CSSWriter] 创建备份失败: ${err.message}`);
    }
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

module.exports = CSSWriter;
