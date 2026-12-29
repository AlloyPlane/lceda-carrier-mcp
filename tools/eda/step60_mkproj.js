const team = 'C:\\Users\\Public\\Documents\\LCEDA-Pro\\projects'; // @内部 测试工程目录，按需改成你自己电脑的 LCEDA-Pro projects 路径
let puuid = null, perr = null;
try {
  puuid = await eda.dmt_Project.createProject('TEST_连线自动化验证', 'TEST_AUTO_ROUTE_' + Date.now().toString().slice(-6), team, undefined, '测试：原理图连线后转PCB并自动布线', 1, 'eprj3');
} catch (e) { perr = e.message; }
await new Promise((r) => setTimeout(r, 2000));
let opened = null, oerr = null;
try { opened = await eda.dmt_Project.openProject(puuid); } catch (e) { oerr = e.message; }
await new Promise((r) => setTimeout(r, 4000));
let boards = null, berr = null, pages = null, pcbs = null;
try { boards = await eda.dmt_Board.getAllBoardsInfo(); } catch (e) { berr = e.message; }
try { pages = await eda.dmt_Schematic.getAllSchematicPagesInfo(); } catch (e) {}
try { pcbs = await eda.dmt_Pcb.getAllPcbsInfo(); } catch (e) {}
return { puuid, perr, opened, oerr, boards: JSON.stringify(boards).slice(0, 1500), berr, pages: JSON.stringify(pages).slice(0, 1000), pcbs: JSON.stringify(pcbs).slice(0, 1000) };
