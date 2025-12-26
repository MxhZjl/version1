/**
 * Vue文件解析器 - 解析Vue单文件组件中的style块
 */

class VueParser {
  /**
   * 提取Vue文件中的所有style块
   * @param {string} content - Vue文件内容
   * @returns {Array} style块数组
   */
  extractStyles(content) {
    const styles = [];
    const styleRegex = /<style([^>]*)>([\s\S]*?)<\/style>/gi;
    let match;
    let index = 0;

    while ((match = styleRegex.exec(content)) !== null) {
      const attrs = match[1];
      const styleContent = match[2];
      const fullMatch = match[0];
      const startIndex = match.index;

      // 计算起始行号
      const beforeStyle = content.substring(0, startIndex);
      const startLine = beforeStyle.split('\n').length;

      // 计算style内容的起始行（跳过<style>标签）
      const tagLine = content.substring(0, startIndex + match[0].indexOf('>') + 1).split('\n').length;

      // 计算结束行号
      const endLine = content.substring(0, startIndex + fullMatch.length).split('\n').length;

      styles.push({
        index: index,
        content: styleContent,
        attrs: this._parseAttrs(attrs),
        startIndex: startIndex,
        endIndex: startIndex + fullMatch.length,
        startLine: tagLine,
        endLine: endLine - 1,
        scoped: attrs.includes('scoped'),
        lang: this._extractLang(attrs),
        raw: fullMatch
      });

      index++;
    }

    return styles;
  }

  /**
   * 替换指定style块的内容
   * @param {string} content - Vue文件内容
   * @param {number} styleIndex - style块索引
   * @param {string} newStyleContent - 新的style内容
   * @returns {string} 修改后的Vue文件内容
   */
  replaceStyleContent(content, styleIndex, newStyleContent) {
    const styles = this.extractStyles(content);
    const targetStyle = styles[styleIndex];

    if (!targetStyle) {
      return content;
    }

    // 构造新的style块
    const tagMatch = targetStyle.raw.match(/^(<style[^>]*>)/);
    const openTag = tagMatch ? tagMatch[1] : '<style>';
    const closeTag = '</style>';

    const newStyleBlock = `${openTag}${newStyleContent}${closeTag}`;

    // 替换原内容
    return (
      content.substring(0, targetStyle.startIndex) +
      newStyleBlock +
      content.substring(targetStyle.endIndex)
    );
  }

  /**
   * 在Vue文件中查找CSS属性的位置
   * @param {string} content - Vue文件内容
   * @param {string} selector - CSS选择器
   * @param {string} property - CSS属性
   * @returns {object|null} 位置信息
   */
  findPropertyInVue(content, selector, property) {
    const styles = this.extractStyles(content);

    for (const style of styles) {
      // 在style内容中搜索
      const result = this._findInStyle(style.content, selector, property);
      if (result) {
        // 调整行号为Vue文件中的绝对行号
        return {
          ...result,
          line: result.line + style.startLine - 1,
          styleIndex: style.index
        };
      }
    }

    return null;
  }

  /**
   * 在style内容中查找属性
   */
  _findInStyle(styleContent, selector, property) {
    // 简单的基于正则的查找
    const lines = styleContent.split('\n');
    let inTargetRule = false;
    let braceDepth = 0;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      // 检查是否进入目标选择器的规则块
      if (line.includes(selector) && line.includes('{')) {
        inTargetRule = true;
        braceDepth = 1;
        continue;
      }

      if (inTargetRule) {
        // 跟踪括号深度
        braceDepth += (line.match(/{/g) || []).length;
        braceDepth -= (line.match(/}/g) || []).length;

        if (braceDepth <= 0) {
          inTargetRule = false;
          continue;
        }

        // 检查属性
        const propRegex = new RegExp(`^\\s*${property}\\s*:`);
        if (propRegex.test(line)) {
          // 提取值
          const valueMatch = line.match(new RegExp(`${property}\\s*:\\s*([^;]+)`));
          return {
            line: i + 1,
            property: property,
            value: valueMatch ? valueMatch[1].trim() : '',
            selector: selector
          };
        }
      }
    }

    return null;
  }

  /**
   * 解析style标签的属性
   */
  _parseAttrs(attrString) {
    const attrs = {};
    const attrRegex = /(\w+)(?:=["']([^"']*)["'])?/g;
    let match;

    while ((match = attrRegex.exec(attrString)) !== null) {
      attrs[match[1]] = match[2] || true;
    }

    return attrs;
  }

  /**
   * 提取lang属性
   */
  _extractLang(attrString) {
    const match = attrString.match(/lang=["']([^"']+)["']/);
    return match ? match[1] : 'css';
  }

  /**
   * 检查是否是Vue文件
   */
  static isVueFile(filePath) {
    return filePath.toLowerCase().endsWith('.vue');
  }
}

module.exports = VueParser;
