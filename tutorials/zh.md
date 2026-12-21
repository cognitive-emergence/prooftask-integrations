# 如何防止你的 AI Agent 交付幻觉：为工作流加上可验证验收节点

**用 LangGraph 和 ProofTask 核对转人工工单，让缺证的交付停在送审前。**

客服 Agent 在对话里说“已为你转接人工”。客户打开工单系统，却找不到对应记录。此时再让模型阅读一遍聊天记录，它仍可能认为转接成功。要判断这句话是否属实，得去接收请求的系统查。

[ProofTask 的客服交付案例](https://prooftask.com/example)里，首版常规问答通过了 38/40，超过约定的 36 题。但另有 10 个转人工用例，只交了前 8 个的记录。买方要求补交第 9 和第 10 个用例的证据。这个动作很重要。记录缺失时，我们还不知道转接是否失败，盲目重试反而可能重复建单。

下面把这项核对写进 LangGraph。示例在线读取 ProofTask 公开模板，在本地模拟两次工单导出。无需模型密钥或 ProofTask 账号，全程没有项目写入。

## 1. 先把验收条件固定下来

打开[客服模板第 4 版](https://prooftask.com/api/public/specifications/customer-support-agent?version=4)，找到 `handoff`。它要求每个用例在该轮回复中转接到指定队列，恰好创建一张工单，并附上客户问题和会话链接。

示例锁定模板的名称、版本和摘要，读取失败或标识不一致就停止。程序只自动检查其中一部分，具体包括 10 个用例是否齐全、每例是否恰好对应一张工单、编号是否唯一、版本与队列是否匹配。规则由开发者明确写入代码。模板里的自然语言不会自行变成测试。

真实项目应以买卖双方确认的约定为准。若约定是 12 个用例，或支持队列另有名称，需同时修改规则和测试数据。

## 2. 运行两个版本的交付

将 [delivery_verification.py](./delivery_verification.py) 保存到当前目录。以下命令适用于 macOS 或 Linux，使用 Python 3.12。

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install 'langgraph==1.3.5' 'httpx==0.29.0'
.venv/bin/python delivery_verification.py
```

程序先输出模板中的原始条款，然后打印两次检查结果。

```text
v1 HOLD #9 no evidence, #10 no evidence
v2 READY_FOR_REVIEW
```

v1 需要补证。v2 通过了本地检查，接下来由买方核对工单内容、转接时间和其余条款。这里没有任何路径能自动得出“客户已接受”。

## 3. 把验收放在工作流必经的位置

使用 [LangGraph 条件边](https://docs.langchain.com/oss/python/langgraph/use-graph-api)决定下一步。所有拟交付的版本都经过 `check`。即使模型输出“全部完成”，也无法跳过检查。

```python
graph.add_conditional_edges(
    "check",
    lambda s: "hold" if s["issues"] else "review",
    {"hold": "hold", "review": "review"},
)
```

把脚本中的 `sample()` 换成工单系统的只读查询。用构建版本、测试批次和用例编号关联记录，读取所有分页，保留原始工单链接和查询时间。工单编号取自接收系统，避免直接采信模型自己填的编号。脚本用整数作为用例键，读入 JSON 对象时要把键转回整数。

| 接收系统返回什么 | 下一步怎么做 |
|---|---|
| 查不到该用例的执行记录，或查询超时 | 暂停并补查。不要自动重复转接 |
| 完整查询确认是零张或多张工单 | 排查漏单或重复建单，修复后在新批次复测 |
| 记录属于旧版本或错误队列 | 找回本版证据，确认是否需要修正路由 |
| 本版十例各有一张不同工单且队列正确 | 送审，继续检查工单里的问题、会话链接和转接时点 |

可以做个反例实验。在 `app.invoke(state)` 前给 v2 的第 10 条记录赋值 `state["tickets"][10] = state["tickets"][9]`，只对 v2 执行。现在仍有十条记录，程序却会输出 `HOLD`，因为两条用例共用了同一个工单编号。

## 4. 把客户决定和具体交付版本对应起来

示例到送审为止。要在真实流程中等待客户，按 [ProofTask 沙箱接入指南](https://prooftask.com/developers/verifiable-acceptance/mcp)配置授权。公共入口只供读取公开信息。项目操作使用受授权的工作区连接，写入前由本人确认。

1. 交付方提交本版报告、测试批次和工单证据。通过 `submitDelivery` 提交时，保留文件名、引用、大小和 SHA-256，便于确认审的是哪一份。
2. 买方通过 `getProjectStatus` 读取当前版本和逐项材料。缺记录时可以选择 `REQUEST_EVIDENCE`，确定不符合要求时可选择 `REQUEST_CHANGES`。只有逐项核对通过且买方明确同意，才通过 `reviewDelivery` 记录 `ACCEPT`。
3. 长任务可以用 [LangGraph interrupt](https://docs.langchain.com/oss/python/langgraph/interrupts) 等待。配置持久化检查点并保留同一线程标识。恢复后重新查询项目，确认决定对应当前交付版本和文件。若已换版，回到检查节点。不要把唤醒消息本身当作客户批准。
4. 如需保存凭证，按指南签发、导出并离线校验结果记录。它能帮助第三方核对客户接受了哪版材料，无法替代对原始工单真实性和业务质量的检查。

这套做法也适用于发票、报表和数据同步。先确定哪个系统能证明动作发生，再约定什么证据足以送审，最后把客户的决定留在被审查的那个版本上。

## 5. 在其他工作流中复用

安装 [LangChain 工具包](../langchain)，运行 [checklist_graph.py](checklist_graph.py)，可以把同一套检查扩展到整张验收清单。示例检查各项有无引用，前面的工单示例则演示怎样核对引用背后的实际结果。两者配合使用，仍需买方确认。

在 [CrewAI](../crewai) 里，用工具查询清单，再给任务绑定来自真实系统的证据快照。在 [Dify](../dify/prooftask) 里，添加 Delivery verification 工具节点，首次传入 `{}` 查看所需材料，再用条件分支处理 `HOLD` 和 `READY_FOR_REVIEW`。遇到查询错误时暂停流程。
