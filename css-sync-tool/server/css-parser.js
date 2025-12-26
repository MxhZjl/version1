/**
 * CSS解析器 - 解析CSS并定位到具体的属性
 */
const csstree = require('css-tree');
const fs = require('fs');

class CSSParser {
  /**
   * 解析CSS内容
   * @param {string} cssContent - CSS内容
   * @returns {object} AST
   */
  parse(cssContent) {
    return csstree.parse(cssContent, {
      positions: true,
      parseValue: true
    });
  }

  /**
   * 在CSS中查找指定选择器和属性的位置
   * @param {string} cssContent - CSS内容
   * @param {string} selector - CSS选择器
   * @param {string} property - CSS属性名
   * @returns {object|null} { start, end, value }
   */
  findProperty(cssContent, selector, property) {
    const ast = this.parse(cssContent);
    let result = null;

    csstree.walk(ast, {
      visit: 'Rule',
      enter: (rule) => {
        // 检查选择器是否匹配
        const ruleSelector = csstree.generate(rule.prelude);
        if (this._selectorsMatch(ruleSelector, selector)) {
          // 在声明块中查找属性
          if (rule.block && rule.block.children) {
            rule.block.children.forEach((declaration) => {
              if (declaration.type === 'Declaration' && declaration.property === property) {
                result = {
                  selector: ruleSelector,
                  property: declaration.property,
                  value: csstree.generate(declaration.value),
                  start: declaration.loc.start,
                  end: declaration.loc.end,
                  ruleStart: rule.loc.start,
                  ruleEnd: rule.loc.end
                };
              }
            });
          }
        }
      }
    });

    return result;
  }

  /**
   * 通过行号定位属性
   * @param {string} cssContent - CSS内容
   * @param {number} line - 行号（1-based）
   * @param {number} column - 列号（1-based）
   * @returns {object|null}
   */
  findPropertyByPosition(cssContent, line, column) {
    const ast = this.parse(cssContent);
    let result = null;

    csstree.walk(ast, {
      visit: 'Declaration',
      enter: (declaration, item, list) => {
        if (declaration.loc) {
          const { start, end } = declaration.loc;
          // 检查位置是否在这个声明范围内
          if (line >= start.line && line <= end.line) {
            // 获取父规则的选择器
            let selector = '';
            let currentNode = declaration;

            // 向上查找Rule节点
            csstree.walk(ast, {
              visit: 'Rule',
              enter: (rule) => {
                if (rule.block && rule.block.children) {
                  rule.block.children.forEach((decl) => {
                    if (decl === declaration) {
                      selector = csstree.generate(rule.prelude);
                    }
                  });
                }
              }
            });

            result = {
              selector: selector,
              property: declaration.property,
              value: csstree.generate(declaration.value),
              start: start,
              end: end
            };
          }
        }
      }
    });

    return result;
  }

  /**
   * 在CSS中修改指定属性的值
   * @param {string} cssContent - CSS内容
   * @param {string} selector - CSS选择器
   * @param {string} property - CSS属性名
   * @param {string} newValue - 新值
   * @returns {object} { content: string, modified: boolean }
   */
  modifyProperty(cssContent, selector, property, newValue) {
    const location = this.findProperty(cssContent, selector, property);

    if (!location) {
      return { content: cssContent, modified: false };
    }

    // 使用位置信息进行精确替换
    const lines = cssContent.split('\n');
    const startLine = location.start.line - 1; // 转换为0-based
    const endLine = location.end.line - 1;

    if (startLine === endLine) {
      // 单行声明
      const line = lines[startLine];
      const before = line.substring(0, location.start.column - 1);
      const after = line.substring(location.end.column - 1);

      // 构造新的声明
      lines[startLine] = `${before}${property}: ${newValue}${after}`;
    } else {
      // 多行声明（较少见）
      const firstLine = lines[startLine].substring(0, location.start.column - 1);
      const lastLine = lines[endLine].substring(location.end.column - 1);

      lines[startLine] = `${firstLine}${property}: ${newValue}${lastLine}`;
      // 删除中间行
      lines.splice(startLine + 1, endLine - startLine);
    }

    return {
      content: lines.join('\n'),
      modified: true,
      location
    };
  }

  /**
   * 添加新属性到指定选择器
   * @param {string} cssContent - CSS内容
   * @param {string} selector - CSS选择器
   * @param {string} property - CSS属性名
   * @param {string} value - 属性值
   * @returns {object} { content: string, added: boolean }
   */
  addProperty(cssContent, selector, property, value) {
    const ast = this.parse(cssContent);
    let targetRule = null;

    csstree.walk(ast, {
      visit: 'Rule',
      enter: (rule) => {
        const ruleSelector = csstree.generate(rule.prelude);
        if (this._selectorsMatch(ruleSelector, selector)) {
          targetRule = rule;
        }
      }
    });

    if (!targetRule) {
      return { content: cssContent, added: false };
    }

    // 在规则块末尾添加新属性
    const lines = cssContent.split('\n');
    const endLine = targetRule.block.loc.end.line - 1;
    const endColumn = targetRule.block.loc.end.column - 1;

    // 查找合适的缩进
    const existingLine = lines[endLine - 1] || lines[endLine];
    const indentMatch = existingLine.match(/^(\s*)/);
    const indent = indentMatch ? indentMatch[1] : '  ';

    // 在闭合括号前插入新属性
    const line = lines[endLine];
    const beforeBrace = line.substring(0, endColumn);
    const afterBrace = line.substring(endColumn);

    lines[endLine] = `${beforeBrace}\n${indent}${property}: ${value};${afterBrace}`;

    return {
      content: lines.join('\n'),
      added: true
    };
  }

  /**
   * 检查两个选择器是否匹配
   */
  _selectorsMatch(selector1, selector2) {
    // 规范化选择器进行比较
    const normalize = (s) => s.replace(/\s+/g, ' ').trim();
    return normalize(selector1) === normalize(selector2);
  }
}

module.exports = CSSParser;
