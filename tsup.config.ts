import { defineConfig } from 'tsup';

export default defineConfig({
    entry: ['src/index.ts'],
    format: ['esm', 'cjs'], // 同时输出 ESM 和 CJS
    dts: true,              // 自动生成 .d.ts 类型声明
    clean: true,            // 每次构建前清空输出目录
    sourcemap: true,        // 生成 sourcemap 方便调试
    splitting: false,       // 库通常关闭代码分割，保持产物简单
    treeshake: true,        // 开启摇树优化，减小体积
});