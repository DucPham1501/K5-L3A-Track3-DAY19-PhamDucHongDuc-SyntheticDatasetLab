# Team

LAB 19 · Dataset từ environment của bạn. Nhóm 1–3 người · 105 phút trong buổi · nộp 12:45–13:00.

Hai phần: **environment** (task + verifier) và **dataset** (sinh → chấm → lọc). Nộp ba thứ: code, dataset, README một trang. Cách chấm: [RUBRIC.md](../RUBRIC.md).

## Thông tin nhóm

- **Tên nhóm** `PhamDucHongDuc`
- **Lớp** `L3A`
- **Nơi nộp** [Repo GitHub của bài làm](https://github.com/DucPham1501/K5-L3A-Track3-DAY19-PhamDucHongDuc-SyntheticDatasetLab)
- **Task** Xếp 5 nhóm vào 2 phòng lab và 3 ca theo ràng buộc về lịch rảnh, sức chứa và máy chiếu.

## Thành viên

| STT | Họ và tên | MSSV | Vai |
| --: | --------- | ---- | --- |
| 1 | Phạm Đức Hồng Đức | `2A202603558` | Environment, verifier, dataset và README |

## Cá nhân

## PhamDucHongDuc-2A202603558

### Phần việc phụ trách

Phụ trách cả hai phần. Phần 1 gồm bộ sinh task, verifier, environment tương tác từng bước và kiểm thử. [schedule.mjs](schedule.mjs) · [guided.mjs](guided.mjs) · [schedule.test.mjs](schedule.test.mjs)

Phần 2 gồm chạy Phi-3 qua Ollama, chấm lịch, lọc trùng và ghi lại cấu hình, kết quả và giới hạn. [pilot.mjs](pilot.mjs) · [Dataset](../data) · [README bài làm](README.md)

### Đóng góp cụ thể

Verifier kiểm ID nhóm, phòng và ca, yêu cầu mỗi nhóm xuất hiện đúng một lần, kiểm lịch rảnh, sức chứa, máy chiếu và xung đột phòng–ca. Trong ca thử lừa, lịch vẫn có đủ 5 dòng nhưng lặp một nhóm và bỏ sót một nhóm. Verifier trả `FAIL` với cả `duplicate_group` và `missing_group`. Ca này được giữ trong bộ kiểm thử hồi quy. [schedule.test.mjs](schedule.test.mjs)

| Lượt chạy | Tổng lượt | PASS | FAIL | Lỗi Ollama | Mẫu giữ | Mẫu loại |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [Cơ bản](../data/pilot/summary.json) | 30 | 2 | 27 | 1 | 2 | 28 |
| [Có gợi ý](../data/pilot-assisted/summary.json) | 30 | 11 | 19 | 0 | 7 | 23 |
| [Sửa lịch một lần](../data/pilot-repair/summary.json) | 15 | 5 | 10 | 0 | 5 | 10 |
| [Đối chứng trên seed mới](../data/pilot-holdout/summary.json) | 15 | 0 | 15 | 0 | 0 | 15 |
| [Xếp lịch từng bước trên seed mới](../data/pilot-guided/summary.json) | 15 | 15 | 0 | 0 | 9 | 6 |

Ở lượt có gợi ý, 19 mẫu bị loại vì trùng phòng–ca và 4 mẫu vì lặp lại lịch đã đạt trên cùng task. Ở lượt xếp lịch từng bước, cả 15 lượt đều đạt và 6 lịch trùng bị lọc. Kết quả 15/15 được đo trên 5 task mới với environment lọc hành động và cho quay lui. Verifier kiểm tính khả thi của lịch 5 nhóm. [Mẫu loại có gợi ý](../data/pilot-assisted/rejected.jsonl) · [Mẫu loại khi xếp từng bước](../data/pilot-guided/rejected.jsonl) · [README bài làm](README.md)

Mã và README có hỗ trợ từ AI coding assistant.

### Bằng chứng

Chạy từ thư mục gốc để kiểm lại verifier và đếm số lượt gốc, số mẫu giữ và số mẫu loại của từng cấu hình từ các tệp JSONL đã lưu.

```powershell
node --test lab/schedule.test.mjs
foreach ($run in 'pilot', 'pilot-assisted', 'pilot-repair', 'pilot-holdout', 'pilot-guided') {
    [pscustomobject]@{
        Run = $run
        Attempts = @(Get-Content "data/$run/raw.jsonl").Count
        Kept = @(Get-Content "data/$run/accepted.jsonl").Count
        Rejected = @(Get-Content "data/$run/rejected.jsonl").Count
    }
}
```
