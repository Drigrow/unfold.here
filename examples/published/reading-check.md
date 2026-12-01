---
{"id": "22222222222222222222222222222222", "revision": "example", "kind": "post", "slug": "reading-check", "title": "排版测试：正文、代码与图片", "summary": "仅用于本地检查页面排版，不会自动导入正式内容库。", "tags": ["排版测试", "Markdown"], "category": "测试", "createdAt": "2026-12-01T00:00:00Z", "english": {"title": "Reading check: text, code and images", "summary": "A local typography sample, never imported into the publishing database.", "tags": ["Typography check", "Markdown"], "body": "This is a local typography sample.\n\n## Text\n\nBoth languages share the same entry, project and photos.\n\n## Code\n\n~~~sh\nssh root@192.168.1.1\n~~~\n\n## Mathematics\n\n$E=mc^2$\n\n## Search\n\nEnglish body search phrase: violet aqueduct.\n"}}
---

这是一篇排版测试。正式构建使用后台生成的固定内容快照，示例文章不进入发布队列。

## 正文与段落

普通页面随浏览器滚动。正文宽度保持在适合长文阅读的范围内；在手机上，导航、段落、图片与代码区域会随可用宽度调整。

这是 **加粗文字**、*斜体文字* 和 `inline_code`。可通过 [归档](/archive/) 回到内容列表。

> 一段引用文字。记录具体过程，保留必要的细节。

### 列表

1. 保存草稿。
2. 生成认证预览。
3. 发布后等待构建完成。

## 长代码与表格

```sh
ssh -o HostKeyAlgorithms=+ssh-rsa -o PubkeyAcceptedAlgorithms=+ssh-rsa root@192.168.1.1 'cat /etc/openwrt_release && ip -6 route show default && logread | tail -n 30'
```

| 项目 | 数据来源 | 用途 |
| --- | --- | --- |
| Markdown | 私有内容 Git 仓库 | 正文与历史版本 |
| 本地图片 | 服务主机磁盘 | 草稿与公开图片 |
| 静态产物 | 外部构建助手 | 线上页面 |

## 数学公式

行内公式 $E=mc^2$。独立公式：

$$
\int_0^1 x^2\,dx=\frac{1}{3}
$$

## 正文检索

这个只出现在正文中的检索词是：紫色水渠。
