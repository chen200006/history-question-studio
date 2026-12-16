/**
 * 进程内任务队列：限制同时调用模型的请求数，避免 100 人同时出题时把接口打爆。
 * 通过环境变量调整：STUDIO_CONCURRENCY（默认 4）、STUDIO_MAX_WAITING（默认 300）。
 */
class TaskQueue {
  constructor(limit, maxWaiting) {
    this.limit = Math.max(1, Number(limit) || 4);
    this.maxWaiting = Math.max(1, Number(maxWaiting) || 300);
    this.running = 0;
    this.q = [];
  }

  run(fn, onStart) {
    return new Promise((resolve, reject) => {
      if (this.q.length >= this.maxWaiting) {
        return reject(new Error('当前排队人数过多（' + this.maxWaiting + ' 人），请稍后再试'));
      }
      this.q.push({ fn, resolve, reject, onStart });
      this.next();
    });
  }

  next() {
    while (this.running < this.limit && this.q.length) {
      const task = this.q.shift();
      this.running++;
      Promise.resolve()
        .then(() => {
          if (typeof task.onStart === 'function') task.onStart();
          return task.fn();
        })
        .then(task.resolve, task.reject)
        .finally(() => {
          this.running--;
          this.next();
        });
    }
  }

  stats() {
    return { running: this.running, waiting: this.q.length, limit: this.limit, maxWaiting: this.maxWaiting };
  }
}

module.exports = { TaskQueue };