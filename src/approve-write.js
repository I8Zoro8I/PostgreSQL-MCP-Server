import { approveWriteRequest } from "./approval-store.js";

const id = process.argv[2];

if (!id) {
  console.error("用法：npm run approve-write -- <request_id>");
  process.exitCode = 2;
} else {
  try {
    const request = await approveWriteRequest(id);
    console.log(`已批准写操作请求 ${request.id}。`);
    console.log(`SQL SHA-256 摘要：${request.sqlSha256}`);
  } catch (error) {
    console.error(`无法批准写操作请求：${error.message}`);
    process.exitCode = 1;
  }
}
