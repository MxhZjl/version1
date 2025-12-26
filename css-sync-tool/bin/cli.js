#!/usr/bin/env node

/**
 * CSS Sync Tool CLI
 */
const { program } = require('commander');
const path = require('path');
const chalk = require('chalk');
const CSSSyncServer = require('../server/index');

program
  .name('css-sync')
  .description('Sync CSS changes from browser DevTools to local source files')
  .version('1.0.0');

program
  .option('-p, --port <port>', 'WebSocket server port', '3456')
  .option('-P, --http-port <port>', 'HTTP server port (for serving injector script)')
  .option('-d, --project <path>', 'Project root directory', process.cwd())
  .option('--no-backup', 'Disable file backup before modification')
  .option('--debug', 'Enable debug mode')
  .action(async (options) => {
    const port = parseInt(options.port, 10);
    const httpPort = options.httpPort ? parseInt(options.httpPort, 10) : port + 1;
    const projectRoot = path.resolve(options.project);

    console.log(chalk.cyan('\n  CSS Sync Tool v1.0.0\n'));

    const server = new CSSSyncServer({
      port,
      httpPort,
      projectRoot,
      backup: options.backup
    });

    try {
      await server.start();

      console.log(chalk.green('\n  服务已启动！\n'));
      console.log(chalk.gray('  按 Ctrl+C 停止服务\n'));

      // 显示使用说明
      console.log(chalk.yellow('  使用方法:'));
      console.log(chalk.gray(`  1. 在你的HTML或Vue项目的入口文件中添加以下脚本:`));
      console.log(chalk.white(`     <script src="http://localhost:${httpPort}/injector.js"></script>\n`));
      console.log(chalk.gray(`  2. 打开浏览器DevTools，修改CSS样式`));
      console.log(chalk.gray(`  3. 修改将自动同步到本地源文件\n`));

      // 处理退出
      process.on('SIGINT', async () => {
        console.log(chalk.yellow('\n  正在关闭服务...'));
        await server.stop();
        console.log(chalk.green('  服务已停止\n'));
        process.exit(0);
      });

      process.on('SIGTERM', async () => {
        await server.stop();
        process.exit(0);
      });

    } catch (err) {
      console.error(chalk.red(`\n  启动失败: ${err.message}\n`));
      process.exit(1);
    }
  });

// 添加init子命令
program
  .command('init')
  .description('Generate configuration file')
  .action(() => {
    const fs = require('fs');
    const configPath = path.join(process.cwd(), 'css-sync.config.js');

    const config = `module.exports = {
  // WebSocket服务端口
  port: 3456,

  // HTTP服务端口（提供注入脚本）
  httpPort: 3457,

  // 项目根目录
  projectRoot: __dirname,

  // 是否在修改前备份文件
  backup: true,

  // 支持的文件类型
  supportedExtensions: ['.css', '.scss', '.sass', '.less', '.vue'],
};
`;

    if (fs.existsSync(configPath)) {
      console.log(chalk.yellow('  配置文件已存在: css-sync.config.js'));
    } else {
      fs.writeFileSync(configPath, config);
      console.log(chalk.green('  已生成配置文件: css-sync.config.js'));
    }
  });

// 添加inject子命令
program
  .command('inject')
  .description('Show injection script snippet')
  .option('-p, --port <port>', 'HTTP server port', '3457')
  .action((options) => {
    const port = options.port;
    console.log(chalk.cyan('\n  复制以下代码到你的HTML文件中:\n'));
    console.log(chalk.white(`  <script src="http://localhost:${port}/injector.js"></script>\n`));
    console.log(chalk.gray('  或者在Vue项目的public/index.html中添加\n'));
  });

program.parse(process.argv);
