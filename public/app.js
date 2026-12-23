// 低性能模式按设备记（存在这台浏览器里）：手机默认开，电脑默认关，两边都能自己切。
// 以前存在服务端的设置只在这台设备还没选过时参考一次
const mobile = matchMedia('(max-width: 760px), (pointer: coarse)').matches;
let choice = null;
try { choice = localStorage.getItem('performanceMode'); } catch { /* 读不了就按默认 */ }
// 手机：性能优先，一直是低性能模式（不画 3D 大脑图），切不了
const phone = /Mobi|iPhone|iPod/i.test(navigator.userAgent);
let performanceMode = phone ? true : choice === 'on' ? true : choice === 'off' ? false : mobile;
document.documentElement.dataset.phone = phone ? 'on' : 'off';
// 手机和很窄的窗口用手机界面：会话列表一屏、对话一屏，占满全屏
const narrow = matchMedia('(max-width: 760px)');
const setCompact = () => document.documentElement.classList.toggle('compact', phone || narrow.matches);
setCompact();
narrow.addEventListener('change', setCompact);
if (!phone && choice === null && !mobile) {
  try {
    const response = await fetch('/api/ui');
    if (response.ok) performanceMode = (await response.json()).performanceMode === true;
  } catch { /* 后端暂时未就绪时按完整模式启动 */ }
}
document.documentElement.dataset.performanceMode = performanceMode ? 'on' : 'off';
await import('/assets/2.3.38-e673d22097edcda508db/brain.js');
