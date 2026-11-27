'use strict';
module.exports = {
  prefix: 'zovoQuartoview',
  triesKey: 'zovoQuartoview.proTrial',
  slot: '#protools',
  tools: [
    { id: 'auditQuartoProject', title: 'Audit Quarto QMD & config', command: 'zovoQuartoview.auditQuartoProject' },
    { id: 'diffQuartoConfigs', title: 'Compare two Quarto files', command: 'zovoQuartoview.diffQuartoConfigs' },
    { id: 'exportQuartoInventory', title: 'Export Quarto inventory', command: 'zovoQuartoview.exportQuartoInventory' },
  ],
};
