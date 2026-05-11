import { readFileTool } from './readFile.js'
import { writeFileTool } from './writeFile.js'
import { runTestTool } from './runTest.js'
import { searchCodeTool } from './searchCode.js'
import { coverageReportTool } from './coverageReport.js'
import { analyzeSourceTool } from './analyzeSource.js'
import { generateMockTool } from './generateMock.js'
import { analyzeTestsTool } from './analyzeTests.js'
import { traceDependencyTool } from './traceDependency.js'
import { skillTool } from './skillTool.js'

export function getTools() {
  return [
    readFileTool,
    writeFileTool,
    runTestTool,
    searchCodeTool,
    coverageReportTool,
    analyzeSourceTool,
    generateMockTool,
    analyzeTestsTool,
    traceDependencyTool,
    skillTool
  ]
}
