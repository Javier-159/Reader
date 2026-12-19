# Reader 个人 AI 后台

日常阅读只需要浏览器。GitHub Pages 发布网页，Cloudflare Worker 调用 OpenAI。所有 AI 功能均需另外配置 API 计费。此目录无需放进 Pages 的静态文件。

## 一次性部署

1. 等 Reader 发布范围确认，取得固定的 Pages 网址。打开 `backend/wrangler.toml`，将 `READER_ORIGIN` 替换为地址栏中的 **HTTPS 协议和域名**。例如网址为 `https://example.github.io/Reader/` 时填 `https://example.github.io`。不要带路径、末尾斜杠或通配符。默认占位域名拒绝请求。把这一项公开配置提交到 Reader 仓库。
2. 在 [Cloudflare](https://dash.cloudflare.com/) 打开 **Workers & Pages → Create application → GitHub**。只授权独立 Reader 仓库。选择生产分支 `main`，项目名 `reader-assistant`，根目录 `backend`，留空构建命令，部署命令填 `npx wrangler@4 deploy`。若账户中已有同名 Worker，先在配置文件和这里同时改成新名字，避免覆盖其他应用。关闭不需要的预览分支构建，然后选择 **Save and Deploy**。Wrangler 会按配置创建 SQLite Durable Object。
3. 在 [OpenAI API 控制台](https://platform.openai.com/api-keys) 为 Reader 单独创建项目密钥，检查项目额度、预算提醒和文本、图像模型权限。建议先用少量额度测试。配置里的 `TEXT_MODEL`、`IMAGE_MODEL` 可按项目权限替换，分别需支持 Responses API 的 reasoning.effort 参数和 Images API 的 PNG 输出。
4. 打开该 Worker 的 **Settings → Variables and Secrets → Add**，选择 **Secret**，逐项保存下表两项运行时机密并部署。不要填进构建日志、仓库、网页源码或聊天。缺少任一项时后台拒绝调用。

| 名称 | 保存的内容 |
| --- | --- |
| `OPENAI_API_KEY` | OpenAI 项目 API 密钥。只放在 Worker。 |
| `READER_TOKEN` | 用密码管理器独立随机生成的 48 位访问口令。允许 32–128 位英文字母、数字、下划线和短横线，避免以 `sk-` 开头。 |

5. 复制自己的 Worker HTTPS 网址。Reader 中的服务地址使用该网址，最终接口路径是 `/v1/tasks`。访问口令只填写 `READER_TOKEN` 的值。切勿把 OpenAI 密钥粘到 Reader 中。仅在你信任的正式网页中输入该口令。
6. 先用无隐私的两三句话和一个公式测试提问，再单独测试一次画图。确认两项都返回可用结果，同时在 [OpenAI 用量页](https://platform.openai.com/usage) 核对账单。图像返回后请核对符号、方向和坐标，再确认插入正文。之后向同一生产分支提交代码即可触发云端更新。若更换运行时口令，浏览器也需输入新口令。

若不连接 GitHub 自动部署，可在有 Node.js 的电脑上进入 `backend` 目录，依次运行下面的命令。密钥和访问口令在提示时分别输入。部署结束后可以关闭终端，电脑无需常驻后台。

```powershell
npx wrangler@4 login
npx wrangler@4 deploy
npx wrangler@4 secret put OPENAI_API_KEY
npx wrangler@4 secret put READER_TOKEN
```

## 数据与重试

- 个人使用。每次调用必须同时匹配网页来源与独立口令。浏览器按域名区分来源，同一账号下其他 `github.io` 路径可能共享浏览器存储。若同一域名上有不可信项目，建议首次迁移前给 Reader 配专用域名。丢失口令时在 Worker 中轮换它。
- 接口只接受 `POST /v1/tasks`，用 `Authorization: Bearer <Reader 访问口令>` 认证，正文严格包含 `id`、`action`、`selection` 和 `instruction`。任务编号为 16–100 位字母、数字、短横线或下划线。动作限 `ask`、`expand`、`draw`、`polish`、`quiz`、`hint`。选区最多 12,000 个 UTF-16 单元，指令最多 1,500 个，JSON 最多 82,000 字节。成功返回 `{text}` 或 `{image}`，图片是嵌入式 PNG。错误返回 `{error,code,retryable}`。
- Worker 仅在请求中处理选区和本次指令。上游接收这些内容和对应动作的系统提示，不接收文章标识、任务编号、阅读进度、口令或备份。文本调用设置 `store: false`。Worker 未启用可观察性日志。云服务可能按各自的数据政策留存必要记录。
- 每个后台共用滚动限额。同时最多 3 项，每分钟 10 项，每 24 小时 120 项，其中图片最多 12 项。每一次实际尝试都占限额。实际费用取决于具体模型和用量。
- 任务编号、内容指纹和处理状态保留约 30 天。为防断线后重复扣费，成功结果用独立访问口令派生的密钥加密，1 小时内同一任务可以重取。时间到后停止返回，后台定时清理。更换口令会使旧临时结果失效。Cloudflare 的存储恢复窗口可能长于应用的保留期限。
- 失败后至少等 3 秒再手动重试，沿用原任务编号和内容。请求仍在处理时返回 `409 busy`。重复请求内容不同则拒绝。成功结果过期或口令改变时，保留期内返回 `410`，不会自动重扣。超过 30 天后不再保证去重。
- 关页或刷新可能中止请求，后台并未承诺关页续跑。上游最长等待 210 秒，失联任务的占位最长 4 分钟。网络异常时上游可能已经计费，手动重试前请检查用量。后台不会主动重发请求。
- 若要暂停计费功能，在 Worker 中删除 `READER_TOKEN` 并部署即可。阅读和本地备份独立可用。

## 本地验证

在 Node.js 24 中，从仓库根目录运行 `node --test backend/service.test.mjs`。测试使用真实内存 SQLite 和 Web Crypto，并模拟 Cloudflare 绑定及 OpenAI 响应。不会联网、部署或计费。测试检查分类提示和请求格式，真实模型遵循提示、作图质量和线上可达性另需实测。

浏览器联调使用 `tests/mock.mjs`，只在回环地址监听。它加载真实 Worker 处理代码，替换 Cloudflare 绑定，并拦截所有上游请求，返回固定文字和测试曲线图。测试口令通过环境变量 `READER_TEST_TOKEN` 临时生成，不要复用正式口令。此脚本只供开发测试，不要部署到线上。

## 官方参考

[连接 GitHub 与 Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/) · [部署配置](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/) · [Worker Secrets](https://developers.cloudflare.com/workers/configuration/secrets/) · [SQLite Durable Objects](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/) · [OpenAI API](https://developers.openai.com/api/docs/quickstart) · [生成图片](https://developers.openai.com/api/docs/guides/image-generation) · [OpenAI 数据控制](https://developers.openai.com/api/docs/guides/your-data)
