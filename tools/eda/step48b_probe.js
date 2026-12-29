const strs = await eda.pcb_PrimitiveString.getAll();
const out = [];
for (const s of strs) {
  const y = s.getState_Y();
  if ((y > -530 && y < -450) || (y > -1670 && y < -1590)) {
    out.push({ t: String(s.getState_Text()), x: s.getState_X(), y, fs: s.getState_FontSize(), lw: s.getState_LineWidth(), rot: s.getState_Rotation(), layer: s.getState_Layer(), font: s.getState_FontFamily ? s.getState_FontFamily() : null });
  }
}
return out;
