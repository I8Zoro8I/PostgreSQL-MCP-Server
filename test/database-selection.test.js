import test from "node:test";
import assert from "node:assert/strict";
import {resolveDatabase} from "../src/database-selection.js";

const config = {
  databaseUrls: {gofishing: "unused", tide: "unused"},
  projectDatabases: {"merchant-legacy": "gofishing"}
};

test("项目后缀和不同分隔符无需逐个配置", () => {
  for (const project of ["gofishing_merchant", "GoFishing——Merchant", "GoFishing-Merchant"]) {
    assert.equal(resolveDatabase({project}, config), "gofishing");
  }
  assert.equal(resolveDatabase({}, {...config, projectName: "GoFishing_merchant"}), "gofishing");
});

test("显式数据库优先，其次是项目映射和最长别名", () => {
  const options = {
    ...config,
    databaseUrls: {...config.databaseUrls, "gofishing-merchant": "unused"},
    projectDatabases: {...config.projectDatabases, "gofishing-admin": "tide"}
  };
  assert.equal(resolveDatabase({project: "gofishing_merchant", database: "tide"}, options), "tide");
  assert.equal(resolveDatabase({project: "merchant_legacy"}, options), "gofishing");
  assert.equal(resolveDatabase({project: "gofishing_admin"}, options), "tide");
  assert.equal(resolveDatabase({project: "gofishing_merchant_api"}, options), "gofishing-merchant");
});

test("未知、歧义或错误配置不会静默查询其他数据库", () => {
  assert.throws(() => resolveDatabase({project: "unknown"}, config), /gofishing, tide/);
  assert.throws(() => resolveDatabase({database: "constructor"}, config), /未配置数据库/);
  assert.throws(() => resolveDatabase({project: "missing"}, {
    ...config, projectDatabases: {missing: "not_configured"}
  }), /未配置数据库 not_configured/);
  assert.throws(() => resolveDatabase({project: "gofishing-merchant"}, {
    ...config, databaseUrls: {tide: "unused"}
  }), /无法根据项目/);
  assert.throws(() => resolveDatabase({project: "gofishing-merchant"}, {
    ...config, databaseUrls: {"gofishing-merchant": "unused", gofishing_merchant: "unused"}
  }), /唯一确定/);
  assert.equal(resolveDatabase({}, {...config, databaseUrls: {tide: "unused"}}), "tide");
});
