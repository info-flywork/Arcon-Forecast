'use strict';

const path = require('path');
const ExcelJS = require('exceljs');

const DEFAULT_TEMPLATE = path.join(__dirname, '../../templates/forecast-template.xlsx');

async function loadTemplate(templatePath = DEFAULT_TEMPLATE) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(templatePath);
  return workbook;
}

function getTemplatePath() {
  return DEFAULT_TEMPLATE;
}

module.exports = { loadTemplate, getTemplatePath, DEFAULT_TEMPLATE };
