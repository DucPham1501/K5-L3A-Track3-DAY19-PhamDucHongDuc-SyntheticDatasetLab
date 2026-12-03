# Xếp lịch phòng lab theo ràng buộc

Model xếp 5 nhóm vào 2 phòng và 3 ca từ dữ liệu tổng hợp. Từng seed tạo ra một bài có lịch hợp lệ đã biết. Model nhận danh sách phòng, ca và nhóm, rồi nộp toàn bộ lịch trong một lượt. Ở mức `open`, mọi nhóm rảnh cả ba ca. Ở mức `tight`, nhóm có ít ca rảnh hơn và một số nhóm lớn cần phòng nhiều chỗ hơn.

## Chạy lại

Cần Node.js 20+. Bước sinh dùng Ollama đang chạy với model `phi3:latest` đã cài. Các lệnh chạy từ thư mục gốc của repo. Dùng thư mục đầu ra mới cho mỗi lần sinh. Nếu Ollama dùng cổng khác, truyền thêm `--host`.

```powershell
node --test lab/schedule.test.mjs
node lab/pilot.mjs generate --model phi3:latest --start 19 --tasks 10 --trials 3 --temperature 0.7 --out data/pilot-new
node lab/pilot.mjs generate --assisted --out data/pilot-assisted-new
node lab/pilot.mjs score --out data/pilot
node lab/pilot.mjs score --out data/pilot-assisted
node lab/pilot.mjs repair --source data/pilot-assisted --out data/pilot-repair-new
node lab/pilot.mjs score --out data/pilot-repair
node lab/pilot.mjs generate --assisted --start 31 --stride 2 --tasks 5 --trials 3 --out data/pilot-holdout-new
node lab/pilot.mjs guided --start 31 --stride 2 --tasks 5 --trials 3 --out data/pilot-guided-new
```

Verifier đọc một JSON chứa danh sách phân công. Nó kiểm ID, mỗi nhóm xuất hiện đúng một lần, đúng ca rảnh, đủ sức chứa và máy chiếu, và mỗi phòng có tối đa một nhóm trong cùng ca. Lịch tham chiếu chỉ dùng để kiểm bộ sinh task.

## Thử các ca dễ chấm nhầm

| Ca kiểm | Kết quả |
|---|---|
| Lịch vẫn đủ 5 dòng nhưng lặp một nhóm và thiếu một nhóm | `FAIL`, báo cả `duplicate_group` và `missing_group` |
| Hai nhóm khác nhau dùng chung phòng và ca | `FAIL` với `room_conflict` |
| Nhóm vượt sức chứa, thiếu máy chiếu và trùng ca bận | `FAIL`, báo riêng cả ba lỗi |
| Output rỗng, hai JSON nối tiếp hoặc thêm trường tự khai `claimedPass` | `FAIL` |
| Lịch hợp lệ khác lịch tham chiếu | `PASS` |

Bộ kiểm thử cũng chạy lại lịch tham chiếu của 200 seed và kiểm tính lặp lại của bộ sinh.

## Dataset và cách đếm

Cả hai lượt chạy dùng Phi-3 cục bộ, seed task 19–28, 3 lượt mỗi task và temperature 0.7. Cấu hình `--assisted` dùng schema JSON và thêm danh sách cặp phòng–ca hợp lệ cho từng nhóm. Model vẫn phải tự ghép các nhóm để tránh trùng phòng–ca.

| Cấu hình | Lượt | PASS | FAIL | Lỗi Ollama | Tỷ lệ PASS | Mẫu giữ | Task có cả PASS và FAIL |
|---|---:|---:|---:|---:|---:|---:|---:|
| Cơ bản | 30 | 2 | 27 | 1 | 2/29 (6,9%) | 2 | 2/10 |
| Có gợi ý | 30 | 11 | 19 | 0 | 11/30 (36,7%) | 7 | 2/10 |

Cấu hình cơ bản [giữ 2 mẫu](../data/pilot/accepted.jsonl), có [27 mẫu FAIL và 1 lỗi Ollama](../data/pilot/rejected.jsonl). Ollama dừng lượt lỗi vì token lặp quá giới hạn. Cấu hình có gợi ý [giữ 7 mẫu](../data/pilot-assisted/accepted.jsonl), loại [19 mẫu trùng phòng–ca và 4 lịch PASS bị trùng](../data/pilot-assisted/rejected.jsonl).

Mỗi thư mục có `raw.jsonl` với task, prompt, seed suy luận và output gốc, cùng `config.json` với digest và cấu hình. Lệnh `score` chạy offline từ hai file này để tạo lại `accepted.jsonl`, `rejected.jsonl` và `summary.json`.

Tỷ lệ PASS lấy số PASS chia cho tổng PASS và FAIL. Lỗi gọi model được đếm riêng. Hai lịch giống nhau trên cùng task được tính là hai lượt PASS, sau đó chỉ giữ một lịch trong dataset. Bảng lý do lỗi đếm số lượt có từng mã, nên một lượt có thể góp vào nhiều dòng.

## Thử sửa lịch theo phản hồi của verifier

Lệnh `repair` lấy các lượt FAIL mức `tight` từ cấu hình có gợi ý và cho model sửa mỗi lịch đúng một lần. Prompt sửa đưa lịch cũ, các cặp phòng–ca còn trống, tên nhóm bị trùng và danh sách lựa chọn theo thứ tự nhóm ít lựa chọn trước. Verifier chấm lại toàn bộ lịch bằng cùng các quy tắc. Log lưu cả lượt gốc và lượt sửa để theo dõi kết quả theo từng cặp.

Trên cùng **15 lượt gốc thuộc 5 task mức `tight`**, số lượt PASS tăng từ **0/15 lên 5/15 (33,3%)** sau một lần sửa. Giữ 5 lịch khác nhau, 10 lượt vẫn FAIL, và 4/5 task có cả PASS lẫn FAIL ở vòng sửa. Cùng model, temperature và seed suy luận được dùng lại. [Tổng hợp](../data/pilot-repair/summary.json) · [Mẫu giữ](../data/pilot-repair/accepted.jsonl) · [Mẫu loại](../data/pilot-repair/rejected.jsonl) · [Log gốc](../data/pilot-repair/raw.jsonl)

**Giới hạn.** Hai lượt pilot ban đầu chỉ có mẫu đạt ở mức `open`. Số liệu sửa lịch đo trên 5 task mức `tight` đã dùng trong pilot, với cả phản hồi lỗi và hướng dẫn xếp lịch trong cùng prompt. Verifier kiểm tính khả thi của lịch 5 nhóm. Các tiêu chí như tối ưu sử dụng phòng hoặc công bằng giữa các nhóm nằm ngoài phạm vi. Mã và README có hỗ trợ từ AI coding assistant.

## Model tương tác từng bước với environment

Environment chọn nhóm còn ít lựa chọn nhất và liệt kê những cặp phòng–ca phù hợp còn trống. Model chọn một cặp qua JSON. Nếu một nhóm hết lựa chọn, environment quay lui để model thử cặp khác. Mỗi lượt có tối đa 9 lần gọi model. Mọi cặp trong lịch hoàn chỉnh đều đến từ câu trả lời của model, và lịch hoàn chỉnh đi qua đúng verifier đã dùng trong các lượt pilot. Bộ sinh chỉ dùng lịch tham chiếu để xác nhận task có lời giải.

Cả hai cấu hình được đo trên cùng seed mức `tight` mới (31, 33, 35, 37, 39), 3 lượt mỗi seed, cùng Phi-3 và temperature 0.7. Cấu hình đối chứng nộp một lịch hoàn chỉnh với schema và gợi ý như pilot trước.

| Cấu hình | PASS | FAIL | Lỗi Ollama | Lịch giữ sau lọc trùng |
|---|---:|---:|---:|---:|
| [Đối chứng nộp một lần](../data/pilot-holdout/summary.json) | 0/15 | 15 | 0 | 0 |
| [Model chọn từng bước](../data/pilot-guided/summary.json) | **15/15 (100%)** | 0 | 0 | 9 |

Có 85 lần gọi model, gồm 34 lần chọn giữa nhiều cặp hợp lệ, và 10 lần quay lui. Cả 15 lượt đều có ít nhất một quyết định với nhiều lựa chọn. [`raw.jsonl`](../data/pilot-guided/raw.jsonl) ghi các lựa chọn, output từng bước, lần quay lui và lịch cuối. [`accepted.jsonl`](../data/pilot-guided/accepted.jsonl) giữ cả lịch và chuỗi hành động để dùng làm dữ liệu tương tác.

Tỷ lệ 100% đo trên năm task mới và thuộc về pipeline có environment lọc hành động và cho quay lui. Cấu hình này tạo dữ liệu lịch hợp lệ, còn hai pilot đầu và vòng sửa cung cấp các lượt PASS/FAIL để phân tích verifier và hành vi model.
