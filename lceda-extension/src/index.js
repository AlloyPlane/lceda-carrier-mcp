/* 插排与电路区块生成器 - 扩展入口脚本（纯脚本，非 ES Module）
 * 编辑器会把本文件文本原样放进 with (sandbox) { ... } 的 AsyncFunction 里执行，
 * 并在末尾自动追加对 registerFn 的调用（兼容官方 esbuild IIFE 全局名 edaEsbuildExportName）。
 * 本文件只做两件事：弹出内置 iframe 面板、显示关于信息；具体生成逻辑全部在 iframe/index.html 内完成。
 */
var edaEsbuildExportName = (function () {
  var IFRAME_ID = 'carrier-block-panel';
  var IFRAME_PATH = '/iframe/index.html';

  async function openPanel() {
    try {
      try {
        var shown = await eda.sys_IFrame.showIFrame(IFRAME_ID);
        if (shown) return true;
      } catch (ignoreShowErr) {
        // 某些版本 showIFrame 在窗口尚未创建或已关闭时可能报错，忽略后继续新建
      }
      var opened = await eda.sys_IFrame.openIFrame(IFRAME_PATH, 1020, 760, IFRAME_ID, {
        title: '插排与电路区块生成器',
        maximizeButton: true,
        minimizeButton: true,
        grayscaleMask: false
      });
      if (!opened) {
        try {
          await eda.sys_Dialog.showInformationMessage('面板未能打开，请稍后再点一次菜单重试。');
        } catch (ignoreDlgErr) {}
      }
      return Boolean(opened);
    } catch (err) {
      try {
        await eda.sys_Dialog.showInformationMessage('打开插排生成面板失败：' + String(err && err.message ? err.message : err));
      } catch (ignoreDlgErr2) {}
      return false;
    }
  }

  async function about() {
    try {
      await eda.sys_Dialog.showInformationMessage(
        '插排与电路区块生成器 v0.2.0\n\n' +
        '点击菜单「插排生成 → 插排与电路区块生成器...」打开面板。\n' +
        '粘贴或选择连线表 JSON，即可在当前编辑器内生成原理图与 PCB 并逐焊盘核对网络。\n' +
        'v0.2.0 新增「AI 直连（本机桥接）」：填入本机桥接地址与配对令牌后，外部 AI 可直接在当前窗口新建工程并画板（不动当前已打开工程）。'
      );
    } catch (e) {}
  }

  function activate() {
    // 扩展激活入口（本插件无需启动时自动弹窗）
  }

  return {
    openPanel: openPanel,
    about: about,
    activate: activate
  };
})();
