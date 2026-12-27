//@ts-check

'use strict';

const path = require('path');

/**@type {import('webpack').Configuration}*/
const config = {
  target: 'node',

  entry: {
    extension: './src/extension.ts',
    askpass: './src/core/remote-client/askpass.js',
    'askpass-runner': './src/core/remote-client/askpass-runner.js',
    'askpass-argv': './src/core/remote-client/askpass-argv.js',
  },
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: '[name].js',
    libraryTarget: 'commonjs2',
    devtoolModuleFilenameTemplate: '../[resource-path]',
  },
  devtool: 'source-map',
  plugins: [{
    apply(compiler) {
      compiler.hooks.thisCompilation.tap('CopyAskpassLaunchers', compilation => {
        compilation.hooks.processAssets.tap('CopyAskpassLaunchers', () => {
          const fs = require('fs');
          ['askpass-runner.cmd', 'askpass-runner'].forEach(file => {
            const content = fs.readFileSync(path.resolve(__dirname, 'src/core/remote-client', file));
            compilation.emitAsset(file, new compiler.webpack.sources.RawSource(content));
          });
        });
      });
    },
  }],
  externals: {
    vscode: 'commonjs vscode',
  },
  resolve: {
    extensions: ['.ts', '.js'],
  },
  module: {
    rules: [
      {
        test: /\.ts$/,
        exclude: /node_modules/,
        use: [
          {
            loader: 'ts-loader',
          },
        ],
      },
    ],
  },
};

module.exports = config;
