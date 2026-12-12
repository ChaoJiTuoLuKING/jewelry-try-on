# 珠宝叠戴体验 · Jewelry Try-On

CHAOJITUOLU 的互动珠宝试戴作品。用 Canvas 2D 合成首饰与接触阴影，用 Web Audio 合成金属碰响。

**[在线试玩 · GitHub Pages](https://chaojituoluking.github.io/jewelry-try-on/)**

## 怎么玩

- 点击底部首饰进行佩戴或摘下。同一位置的款式会自动替换。
- 首饰落位时有闪光和轻微的金属碰响。戒指、手镯和手链声音各有区别。
- 鼠标移到手上的首饰会触发扫光。点击首饰可查看完整佩戴照片，切换款式或直接试戴。
- 用 Tab 移动焦点，在底部首饰按钮按 ↑ 打开详情。详情内可用 ← / → 浏览，按 Esc 返回。

## 本地运行

需要 Node.js 22.12 或更新版本。

```bash
npm install
npm run dev
```

打开 [本地试玩](http://127.0.0.1:5179/)。执行 `npm run build` 生成 `dist/`，再用 `npm run preview` 预览构建。静态资源使用相对路径，支持部署到站点子目录。GitHub Pages 从 `gh-pages` 分支根目录发布。

在 **3d Animation** 工作区也可从作品库首页进入。单项目开发命令为 `npm run project -- dev jewelry-try-on`。

## 文件结构

| 路径 | 用途 |
| --- | --- |
| `index.html`、`src/style.css` | 页面结构和样式 |
| `src/app.js` | 图层合成、佩戴动画、扫光、音效和详情交互 |
| `src/catalog.js` | 首饰目录、定位、款式和冲突规则 |
| `public/media/thumbs/` | 叠戴底图与首饰局部图 |
| `public/media/details/` | 保留光影和皮肤纹理的完整佩戴图 |
| `project.json`、`public/cover.jpg` | 作品库卡片信息和封面 |

## 许可

源代码采用 [MIT 许可证](LICENSE)。演示图像的来源和使用范围见 [素材说明](ASSETS.md)。
