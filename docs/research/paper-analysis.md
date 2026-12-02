# Sonic Kiln 核心技术参考论文分析

核查日期为 2026-11-29。本文基于两篇论文的正文和附录、作者仓库的 README 与相关配置、实现入口和演示页。文中的评估结果来自论文，本地实验见[技术可行性与验证计划](technical-feasibility.md)。

## CTAG · Creative Text-to-Audio Generation via Synthesizer Programming

Manuel Cherep、Nikhil Singh 和 Jessica Shand，ICML 2024。作者把声音生成写成参数反求问题。输入一段文字，为一个能直接产生波形的合成器寻找可读、可调的参数。演示页提供 AudioSet-50、ESC-50 和不同提示词形式的示例。[ICML 论文记录](https://proceedings.mlr.press/v235/cherep24a.html) · [全文及附录](https://arxiv.org/html/2406.00294v1) · [仓库](https://github.com/PapayaResearch/ctag) · [演示](https://ctag.media.mit.edu/)

### 合成架构与参数

SynthAX 是基于 JAX 的模块化合成器。CTAG 采用其中的单音 Voice 拓扑，共 78 个参数，包含正弦与可在方波和锯齿之间变化的振荡器、噪声源、两个低频振荡器、六组 ADSR 包络、增益和混音模块。ADSR 描述一次触发的起音、衰减、持续电平和释放。低频振荡器提供周期性调制。调制混音器将控制信号组合后送往音高和振幅等目标。论文使用 480 Hz 控制率和 48 kHz 音频采样率。[论文 §3.1](https://arxiv.org/html/2406.00294v1#S3.SS1)

作者测试了更小的噪声与振荡器组合，以及带 FM 的 130 参数变体。Voice 在该实验中表现最好。对比的成品时长为 1、2、3、4 秒，2 秒在该设置下综合表现最好。这些结果用于选择 CTAG 的配置，百毫秒级游戏音效仍需测量。[论文 §4.1](https://arxiv.org/html/2406.00294v1#S4.SS1)

### CLAP 和优化

LAION-CLAP 通过音频与文本配对的对比式预训练，把两种输入投影到可比较的向量空间。CTAG 用 `audioset-best` 权重，以 HTSAT 编码声音、RoBERTa 编码文本，得到 512 维嵌入。文本向量在每条提示内复用。论文把音频向量与文本向量的负点积作为待最小化目标。对两个向量先做单位长度归一化时，点积就等于余弦相似度。分数衡量这一模型判断的语义匹配程度。[论文 §3.2–3.3](https://arxiv.org/html/2406.00294v1#S3.SS2) · [LAION-CLAP 论文](https://arxiv.org/abs/2211.06687) · [CTAG 权重清单](https://github.com/PapayaResearch/ctag/blob/main/checkpoints.txt)

作者遇到合成器梯度不稳定的问题，采用无梯度优化。参数从归一化区间均匀初始化，每轮由 Evosax 提出一批参数，SynthAX 渲染，CLAP 批量评分，优化器据分数更新下一轮的提案。论文比较随机搜索、简单遗传算法、CMA-ES、粒子群和学习型演化策略等。Learned Evolution Strategy（LES）在报告的消融设置中表现最好。仓库默认 Voice、2 秒、300 轮、每轮 50 个候选，量级约为每条提示 15,000 次候选评估。[论文 §3.2、§4.1、附录 A.1](https://arxiv.org/html/2406.00294v1) · [仓库默认配置](https://github.com/PapayaResearch/ctag/blob/main/ctag/conf/config.yaml)

### 编辑与证据边界

CTAG 展示了在两组参数间插值生成中间音色，优化单位仍是单条提示。参数可交给人继续调节。论文把借助历史参数初始化和增加调参界面列为后续方向。作者的实验包括独立 AST 分类、频谱特征和随机顺序人工试听。10 名听众实验中的类别识别率为 CTAG 56.0%、AudioGen 59.5%、AudioLDM 34.0%。附录中，针对 CLAP 优化的 CTAG 样本甚至可以比真实录音得到更高的 CLAP 分数，因此 Sonic Kiln 需要把搜索分数和人工判断一起记录。[论文 §4.2–5、附录 A.2](https://arxiv.org/html/2406.00294v1)

## InstructFX2FX · A Multi-Turn Text-to-Effect System for Sequential Audio Effect Refinement

Song-Ze Yu 等，DAFx 2026 Demo，分析采用 arXiv v3。系统接收已有的干声录音，例如钢琴或小提琴，用文字逐轮修改处理链。输出是处理后的声音及效果参数，声源来自原录音。演示页可以对比干声与结果，也能沿优化轨迹试听中间状态。[DAFx 论文记录](https://dafx.de/paper-archive/details/uzIonHo4rWroHWoHZ0KhIg) · [全文](https://arxiv.org/html/2606.22005v3) · [仓库](https://github.com/vaclisinc/InstructFX2FX) · [演示](https://instructfx2fx.vaclis.net/)

### 架构与多轮状态

会话保留当前效果链、参数以及以往各轮的指令和结果。LLM 从注册过的效果工具中选择需要加入的效果并初始化参数。已有同类效果会交给路由器复用，以便在原参数上修改。每轮用当前参数从干声重渲染，历史状态为下轮提供上下文。仓库还提供 Python 运行入口和 React/FastAPI 交互原型。[论文 §2、§3.1–3.2](https://arxiv.org/html/2606.22005v3#S3) · [仓库架构与运行说明](https://github.com/vaclisinc/InstructFX2FX#architecture)

| 路由 | 处理方式 |
| --- | --- |
| 仅初始化 | 请求的效果都没有已有参数时，由 LLM 给出参数。公开实现只渲染一次。 |
| 仅复用 | 所需效果已有参数，以当前参数为起点继续优化。 |
| 混合 | 初始化缺少的效果，与已有参数合并后进入优化。 |

论文概括了三种路由和随后的优化后端。首次路由只初始化、只渲染一次，是 README 和公开路由实现明确给出的运行细节。用户能试听优化途中保存的检查点，在不同强度间做选择。对 Sonic Kiln 来说，值得借鉴的是把用户选中的版本作为下一轮的起点，并允许显式锁定要保留的参数。[README 路由说明](https://github.com/vaclisinc/InstructFX2FX#architecture) · [路由实现](https://github.com/vaclisinc/InstructFX2FX/blob/main/src/agents/parser.py#L176-L215) · [演示](https://instructfx2fx.vaclis.net/)

### 效果机制与优化后端

可微分路径用 DASP 处理 EQ 与混响。EQ 改变频带增益，混响增加随时间衰减的空间尾音。渲染与评分之间保留梯度，可据此调整效果参数。另一路把 Pedalboard 的压缩、失真、延迟、降位深和移调当作黑盒，用贝叶斯优化根据历史分数决定下一个值得尝试的参数。混合链在公开实现中先处理 DASP，再把音频交给 Pedalboard。[论文 §3.3](https://arxiv.org/html/2606.22005v3#S3.SS3) · [仓库后端说明](https://github.com/vaclisinc/InstructFX2FX#available-effects)

三种目标都使用 CLAP 嵌入的余弦相似度。语义目标提高当前音频与目标指令的相似度。方向目标计算候选音频相对于本轮初始音频的向量变化，再将它与源描述到目标描述的文本向量变化对齐。论文实验 2 的源描述取目标词的语义反义词。正负引导目标提高对正向描述的相似度，同时压低对负向描述的相似度。方向目标提供变化方向，参数锁定和版本对比仍有独立价值。[论文 §3.3、§4.4](https://arxiv.org/html/2606.22005v3)

预处理也影响结果。公开 CLAP 包装器会把立体声转为单声道，随后以 `sample_rate` 为样本数截断。默认 `sample_rate` 为 48,000，所以这段实现只保留约 1 秒，虽然行内注释写的是 10 秒。Sonic Kiln 的打分工具需要记录实际参与评价的帧数和填充方式。[CLAP 包装器](https://github.com/vaclisinc/InstructFX2FX/blob/main/src/embeddings/clap.py#L60-L86)

### 独立评价与边界

论文用 SocialFX 的 EQ 参数为钢琴和小提琴构造参考分布。MMD（最大均值差异）衡量输出与参考的特征分布差距，主评价用 35 维 DSP 特征。10 个有方向的描述词对中，9 个优于 LLM 初始化后再次询问 LLM 的基线。轨迹实验分别对照前一轮和本轮单独应用的 EQ，报告 10 对中有 9 对向新描述靠近，同时维持对旧描述的匹配。单词消融中，优化后 DSP 特征 MMD 从 0.752 降至 0.674，Fx-Encoder++ 特征 MMD 从 0.752 降至 0.643，8 个词中 7 个改善。作者报告了 CLAP 与感知或独立特征不一致、轨迹过冲、黑盒路径不稳定和每轮延迟。对百毫秒级游戏音效的结论须由自己的实验和听评得出。[论文 §4–5](https://arxiv.org/html/2606.22005v3#S4)

## 许可证核查

| 对象 | 公开许可证据 | Sonic Kiln 的使用方式 |
| --- | --- | --- |
| CTAG 论文与 CTAG 源码 | arXiv 版论文为 CC BY 4.0，代码仓库有 MIT `LICENSE`。SynthAX 仓库也声明 MIT。 | 署名引用论文。当前报告借鉴方法，后续合成与搜索独立实现。若将来复用 MIT 代码，保留版权及许可声明并核查依赖。 [论文](https://arxiv.org/html/2406.00294v1) · [CTAG LICENSE](https://github.com/PapayaResearch/ctag/blob/main/LICENSE) · [SynthAX](https://github.com/PapayaResearch/synthax) |
| InstructFX2FX 论文与公开仓库 | 论文为 CC BY 4.0。检查时仓库根目录与 README 未发现源码许可，默认分支的 `LICENSE` URL 返回 404。 | 署名引用论文和技术思路。引用仓库以说明观察结果，独立实现项目功能。源码与演示资产的复用需有逐项授权。 [论文](https://arxiv.org/html/2606.22005v3) · [仓库](https://github.com/vaclisinc/InstructFX2FX) · [GitHub 许可说明](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/licensing-a-repository) |
| CLAP 源码及模型权重 | LAION-CLAP 源码为 CC0-1.0。CTAG 链接的 `lukewys/laion_clap` 权重仓标为 CC0-1.0。拟用于验证的 Hugging Face `laion/clap-htsat-unfused` 模型卡另标 Apache-2.0。 | 以实际使用的权重仓、版本与声明为准，记录来源和 revision。验证使用本地缓存的权重。 [LAION-CLAP LICENSE](https://github.com/LAION-AI/CLAP/blob/main/LICENSE) · [CTAG 所需权重仓](https://huggingface.co/lukewys/laion_clap) · [拟用模型卡](https://huggingface.co/laion/clap-htsat-unfused) |
| 演示音频、录音与数据集 | 上述源码和论文的许可证不足以确认每个音频资产的再分发权。 | 对照音和候选音频由 Sonic Kiln 程序化生成。外部素材若进入后续实验，逐个记录来源、许可与署名。 [CTAG 演示](https://ctag.media.mit.edu/) · [InstructFX2FX 演示](https://instructfx2fx.vaclis.net/) |
