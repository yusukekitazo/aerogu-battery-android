# zmk-aerogu-host

ZMKの部品。接続先（USB、BT_SEL 0〜4）ごとに、CtrlとCommand(GUI)の入れ替えと、US→JISの記号の変換と、はじめに使う層を切り替えます。aerogu Studio（このリポジトリの `main`）が、キーボードの `west.yml` とキーマップに書き足して使います。

- 変換そのものは [zmk-layout-shift](https://github.com/kot149/zmk-layout-shift)（MIT）、OSの判別は [zmk-feature-os-detection](https://github.com/cormoran/zmk-feature-os-detection)（MIT）を使います。
- `&kp` を置き換えるので、キーマップの割り当ては変えません。
- 設定はFWの中だけにあり、キーボードの記憶領域には保存しません。

```dts
#include <behaviors.dtsi>
#include <aerogu_host.dtsi>

&aerogu_host {
    command = <2 2 2 2 2 2>; /* USB、BT_SEL 0〜4。0=そのまま 1=入れ替え 2=Mac、iPhone、iPadのときだけ */
    jis = <2 2 2 2 2 2>;     /* 0=US 1=接続先がJIS配列として読む 2=OSで決める */
    os-jis = <0 1 0>;        /* Windows、Mac・iPhone・iPad、Android・Linux。1=JIS */
    first-layer = <0 0 4 255 0 0>; /* つながっている間オンにする層。0=なし 255=OSで決める */
    os-first-layer = <0 4 0>;
};
```
