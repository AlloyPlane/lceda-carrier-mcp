// 统一自动布线验收判定：官方 IPCB_AutoRoutingResult.success 仅表示流程走完，
// 必须结合 failedNets 与 successNetsCount/totalNetsCount 判断是否全部布通。
export function evaluateAutoRoute(ar, { autoRouteEnabled = true } = {}) {
  if (autoRouteEnabled === false) {
    return { ok: null, enabled: false, failedNets: [], successNetsCount: null, totalNetsCount: null, reason: null };
  }
  if (!ar || typeof ar !== 'object') {
    return { ok: false, enabled: true, failedNets: [], successNetsCount: null, totalNetsCount: null, reason: '自动布线未返回结果（可能抛异常或被跳过）' };
  }
  const failedNets = Array.isArray(ar.failedNets) ? ar.failedNets.map(String) : [];
  const successNetsCount = typeof ar.successNetsCount === 'number' ? ar.successNetsCount : null;
  const totalNetsCount = typeof ar.totalNetsCount === 'number' ? ar.totalNetsCount : null;
  const reasons = [];
  if (ar.success !== true) reasons.push('autoRouting.success !== true（布线流程未正常完成）');
  if (failedNets.length > 0) reasons.push(failedNets.length + ' 个网络未布通');
  if (successNetsCount !== null && totalNetsCount !== null && successNetsCount < totalNetsCount) {
    reasons.push('布通网络数 ' + successNetsCount + '/' + totalNetsCount);
  }
  if (typeof ar.routedNets === 'number' && typeof ar.totalNets === 'number' && ar.routedNets < ar.totalNets && !reasons.length) {
    reasons.push('布通网络数 ' + ar.routedNets + '/' + ar.totalNets);
  }
  return {
    ok: reasons.length === 0,
    enabled: true,
    failedNets,
    successNetsCount,
    totalNetsCount,
    reason: reasons.length ? reasons.join('；') : null
  };
}
