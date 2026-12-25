# openclipper

[English](README.md)

[atomd](https://atomd.dinoai.fun) 网页剪藏的站点读取器。把链接分享给 App，对应网站的读取器会把网页变成一篇干净的 Markdown 笔记：标题、作者、日期、标签、正文和图片。

每个网站是 [`sites/`](sites) 里的一个小文件夹。加一个文件夹，App 就能多读一个网站，不用等 App 发新版。

## 添加一个网站

需要 [Node.js](https://nodejs.org) 22.18 或更高版本，以及 Chrome 或 Chromium。

```sh
git clone https://github.com/ryzencool/openclipper
cd openclipper
npm ci
npm run new -- "https://blog.example.com/posts/42"
```

`new` 会保存网页，猜出哪一部分是正文，并建好一个带测试的文件夹：

```text
sites/example/
  site.json              名称、域名、链接模式、一个真实链接、规则
  tests/article/
    case.json            链接，以及网络返回什么
    page.html            一个很小的网页，结构和原站一样，内容是编的
    expected.md          应该得到的笔记
```

然后修改规则，直到笔记正确：

```sh
npm run try -- "https://blog.example.com/posts/42"   # 读取真实网页，打印笔记
npm run snapshot -- example                          # 写入 expected.md
npm test
```

`try` 的结果满意后，就可以提交 PR 了。

**用 AI 编程工具**：打开这个文件夹，对它说「支持 https://blog.example.com/posts/42」。它会按 [AGENTS.md](AGENTS.md) 里的步骤做。提交之前，请自己读一遍它生成的笔记。

## 用规则还是脚本

**规则**是写在 `site.json` 里的 CSS 选择器，大多数文章和博客用它就够了：

```json
{
  "name": { "en": "Example Blog", "zh-CN": "示例博客", "zh-TW": "範例部落格" },
  "hosts": ["blog.example.com"],
  "patterns": ["/posts/*"],
  "links": ["https://blog.example.com/posts/42"],
  "rules": {
    "content": ".post-body",
    "author": ".byline",
    "published": "time",
    "remove": [".share", ".related"]
  }
}
```

**脚本**是 `site.json` 旁边的 `site.ts`，这时 `site.json` 里不写 `rules`。正文来自接口或网页里的数据，或者只靠选择器不够时，才需要它。[`sites/juejin`](sites/juejin) 是一个简短的例子。

## 视频

笔记里或刚复制的 YouTube、哔哩哔哩、抖音、快手、微博、小红书、X、TikTok、Instagram、Threads、Bluesky、Facebook、Reddit、Tumblr、Pinterest、Imgur、TED、Loom、Streamable、Rumble、Odysee、PeerTube、互联网档案馆的视频链接，以及 Twitch、Kick 的片段，atomd 会给出**保存视频**和**只存声音**：下载文件，放进笔记，视频用网站的封面；一条内容里有几个视频就都存下来。**转成文字**把里面说的话放进笔记：网站不登录就给字幕的，直接用字幕；否则把声音发给你在 atomd 设置 → 语音 里添加的语音转文字服务。需要登录或付费的视频不处理。给网站加一个 `media.ts` 就有这个功能，见 [AGENTS.md](AGENTS.md#mediats)。

## 命令

| 命令 | 作用 |
|---|---|
| `npm run new -- <链接>` | 从一个链接开始添加网站。`--script` 用脚本，`--id` 指定文件夹名 |
| `npm run try -- <链接> [网站]` | 读取真实链接，打印笔记 |
| `npm run snapshot -- <网站>` | 写入这个网站各个测试的笔记 |
| `npm test` | 运行全部离线测试。`SITE=example npm test` 只测一个网站 |
| `npm run validate` | 检查所有网站的声明 |
| `npm run typecheck` | 检查类型 |
| `npm run check-live [-- <网站>]` | 读取各网站的真实链接 |
| `npm run build` | 把插件写到 `dist/` |

## 读取器怎样到达 App

openclipper 是一个普通的 atomd 插件。PR 通过测试和审核后，发布时所有网站随插件的一次更新到达 App。App 里也自带一份，不安装插件也能剪藏；两份里用较新的那一份。

## 哪些内容会离开设备

读取器只向你分享的那个网站发请求，只有一处例外：X 只在自己的 App 里显示长文，所以读取 X 长文时，链接会发给第三方 `api.fxtwitter.com`，由它给出正文。

## 许可

[MIT](LICENSE)。打包后的脚本包含 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 里列出的库。本项目与所读取的网站没有关联，网站名称归各自所有者。
