# 安全策略（Security Policy）

本文件说明如何向 daily-suite 报告安全漏洞，以及维护者对漏洞的处置方式。

## 支持范围

本仓库是家庭自用工具合集，仅对主分支（`main`）的最新版本提供安全支持；
历史版本、已删除的功能分支不在支持范围内。

## 上报渠道

请优先通过 GitHub 的私有安全通告（private security advisory）提交漏洞详情：
<https://github.com/cswhrdf/daily-suite/security/advisories/new>

若无法使用该功能，请直接联系维护者，切勿在公开 issue 中披露漏洞细节。

## 处理原则

- 按漏洞严重程度（CVSS）排优先级处理；
- 修复后发布说明，并视情况通知上报者；
- 本仓库为自用项目，不承诺固定的响应或修复时限（SLA）。

## 范围外

以下情况不属于本安全策略的受理范围：

- 第三方依赖的已知 CVE：由 Dependabot / Renovate 的升级流程统一处理；
- 仅存在于 `docs/`、示例代码、CI 演示等非运行时代码中的问题；
- 需要物理访问或已获取主机权限才能利用的问题。
